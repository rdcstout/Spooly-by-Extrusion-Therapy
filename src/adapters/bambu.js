const mqtt = require('mqtt');
const { activeTool } = require('../active-tool');
const { isR1 } = require('../printers');
const { classifyConnectionError, status } = require('../bambu-connection-status');

const coolingCodes = new Map([
  ['0300AE0000010001', 'TEMP SENSOR ERROR'],
  ['0300AE0000010002', 'TEMP SENSOR ERROR'],
  ['0300AE0000010003', 'COOLANT TOO HOT'],
  ['0300AE0000010004', 'LOW COOLANT'],
  ['0300AE0000010005', 'LOW COOLANT FLOW'],
  ['05FC00000003000B', 'COOLANT TEMP ERROR'],
  ['05FC000000030011', 'LOW COOLANT FLOW'],
  ['05FC000000030012', 'LOW COOLANT'],
  ['0300806D', 'COOLING ERROR'],
  ['050040C6', 'LOW COOLANT'],
]);

function coolingFault(print) {
  const hex = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff
    ? n.toString(16).padStart(8, '0').toUpperCase() : '';
  if (Array.isArray(print.hms)) {
    for (const entry of print.hms) {
      const attr = hex(entry?.attr);
      const code = hex(entry?.code);
      const label = attr && code && coolingCodes.get(attr + code);
      if (label) return label;
    }
  }
  const raw = print.print_error;
  return coolingCodes.get(typeof raw === 'string' ? raw.toUpperCase().replace(/^0X/, '') : '')
    || coolingCodes.get(hex(Number(raw))) || null;
}

class BambuAdapter {
  constructor(config, options = {}) {
    this.config = config;
    this.connectClient = options.connectClient || mqtt.connect;
    this.telemetryTimeoutMs = Number(options.telemetryTimeoutMs) || 12000;
    this.latest = null;
    this.latestPrint = {};
    this.client = null;
    this.hasObservedActiveJob = false;
    this.completionDismissed = false;
    this.completionTimer = null;
    this.completionHoldMs = Number(config.completionHoldMs) || 7500;
    this.telemetryTimer = null;
    this.hasAuthenticated = false;
    this.hasReceivedTelemetry = false;
    this.lastConnectionCode = null;
    this.isDisconnecting = false;
  }

  connectionStatus(callback, value) {
    if (this.hasConnected && value.phase !== 'connected') return;
    if (value.code && value.code === this.lastConnectionCode) return;
    this.lastConnectionCode = value.code || null;
    callback({
      id: this.config.id,
      name: this.config.name,
      type: 'bambu',
      ...value,
    });
  }

  startTelemetryTimeout(onConnectionStatus) {
    clearTimeout(this.telemetryTimer);
    this.telemetryTimer = setTimeout(() => {
      if (!this.hasReceivedTelemetry && !this.lastConnectionCode) {
        this.connectionStatus(onConnectionStatus, status('noTelemetry'));
      }
    }, this.telemetryTimeoutMs);
  }

  connect(onUpdate, onConnected = () => {}, onConnectionStatus = () => {}) {
    if (this.client) return;
    this.isDisconnecting = false;
    this.connectionStatus(onConnectionStatus, status('connecting'));
    try {
      this.client = this.connectClient(`mqtts://${this.config.host}:8883`, {
        username: 'bblp',
        password: this.config.accessCode,
        rejectUnauthorized: false,
        connectTimeout: 4000,
        reconnectPeriod: 5000,
      });
    } catch (error) {
      this.connectionStatus(onConnectionStatus, classifyConnectionError(error));
      return;
    }
    this.client.on('connect', () => {
      this.hasAuthenticated = true;
      this.connectionStatus(onConnectionStatus, status('authenticated'));
      this.client.subscribe(`device/${this.config.serial}/report`, (error, granted = []) => {
        if (error || granted.some((entry) => Number(entry?.qos) === 128)) {
          this.connectionStatus(onConnectionStatus, status('subscription'));
          return;
        }
        this.startTelemetryTimeout(onConnectionStatus);
        this.client.publish(`device/${this.config.serial}/request`, JSON.stringify({
          pushing: { sequence_id: '0', command: 'pushall' },
        }));
      });
    });
    this.client.on('message', (_topic, payload) => {
      try {
        const report = JSON.parse(payload.toString());
        if (!this.hasReceivedTelemetry && this.hasConnected &&
            typeof (report.print || report).gcode_state !== 'string') return;
        this.processReport(report, onUpdate);
      } catch (_) {
        this.connectionStatus(onConnectionStatus, status('malformedTelemetry'));
        return;
      }
      if (!this.hasReceivedTelemetry) {
        this.hasReceivedTelemetry = true;
        clearTimeout(this.telemetryTimer);
        this.telemetryTimer = null;
        if (!this.hasConnected) {
          this.hasConnected = true;
          this.connectionStatus(onConnectionStatus, status('connected'));
          onConnected(this.config);
        }
      }
    });
    this.client.on('error', (error) => {
      if (!this.isDisconnecting && !this.hasReceivedTelemetry) {
        this.connectionStatus(onConnectionStatus, classifyConnectionError(error));
      }
    });
    this.client.on('close', () => {
      if (!this.isDisconnecting && this.hasReceivedTelemetry) {
        clearTimeout(this.completionTimer);
        this.completionTimer = null;
        this.latestPrint = {};
        this.hasReceivedTelemetry = false;
        this.hasAuthenticated = false;
        this.latest = { id: this.config.id, name: this.config.name, type: 'bambu', status: 'offline', message: '' };
        onUpdate(this.latest);
        return;
      }
      if (!this.isDisconnecting && !this.hasReceivedTelemetry && !this.lastConnectionCode) {
        this.connectionStatus(onConnectionStatus, status(this.hasAuthenticated ? 'disconnected' : 'network'));
      }
    });
  }

  processReport(report, onUpdate = () => {}) {
    const incoming = report.print || report;
    const previousStage = String(this.latestPrint.gcode_state || 'IDLE').toUpperCase();
    const changedJob = ['subtask_name', 'gcode_file'].some(key =>
      incoming[key] && this.latestPrint[key] && incoming[key] !== this.latestPrint[key]);
    const previousDevice = incoming.device === null || changedJob ? {} : this.latestPrint.device || {};
    const incomingDevice = incoming.device;
    const device = incomingDevice ? {
      ...previousDevice,
      ...incomingDevice,
      ...(incomingDevice.nozzle ? {
        nozzle: { ...previousDevice.nozzle, ...incomingDevice.nozzle },
      } : {}),
      ...(incomingDevice.water_cool ? {
        water_cool: { ...previousDevice.water_cool, ...incomingDevice.water_cool },
      } : {}),
      ...(incomingDevice.extruder ? {
        extruder: { ...previousDevice.extruder, ...incomingDevice.extruder },
      } : {}),
    } : previousDevice;
    this.latestPrint = {
      ...this.latestPrint,
      ...incoming,
      ...(incoming.task_info ? { task_info: { ...this.latestPrint.task_info, ...incoming.task_info } } : {}),
      ...(incomingDevice || this.latestPrint.device ? { device } : {}),
    };
    const stage = String(this.latestPrint.gcode_state || 'IDLE').toUpperCase();
    if (isR1(this.config) && (stage === 'PREPARE' || (stage === 'RUNNING' &&
        !['RUNNING', 'PAUSE'].includes(previousStage)))) {
      this.latestPrint.mc_percent = incoming.mc_percent ?? null;
      this.latestPrint.mc_remaining_time = incoming.mc_remaining_time ?? null;
    }
    // A new job needs a fresh rack report. Never carry a parked job's tool forward.
    if (!['RUNNING', 'PAUSE'].includes(stage) && this.latestPrint.device?.nozzle) {
      this.latestPrint.device = { ...this.latestPrint.device, nozzle: null };
    }

    if (stage === 'RUNNING' || stage === 'PAUSE') {
      this.hasObservedActiveJob = true;
      this.completionDismissed = false;
      clearTimeout(this.completionTimer);
      this.completionTimer = null;
    } else if (stage !== 'FINISH') {
      clearTimeout(this.completionTimer);
      this.completionTimer = null;
      if (stage === 'IDLE' || stage === 'FAILED') this.hasObservedActiveJob = false;
      this.completionDismissed = false;
    }

    const finishIsComplete = stage === 'FINISH' && this.hasObservedActiveJob && !this.completionDismissed;
    if (finishIsComplete && !this.completionTimer) {
      this.completionTimer = setTimeout(() => {
        this.completionTimer = null;
        this.completionDismissed = true;
        this.hasObservedActiveJob = false;
        this.latest = this.toPrinterState({ print: this.latestPrint }, { finishIsComplete: false });
        onUpdate(this.latest);
      }, this.completionHoldMs);
    }

    const stoppedEvent = stage === 'FAILED' && ['RUNNING', 'PAUSE'].includes(previousStage);
    this.latest = this.toPrinterState({ print: this.latestPrint }, { finishIsComplete, stoppedEvent });
    onUpdate(this.latest);
    return this.latest;
  }

  toPrinterState(report, { finishIsComplete = true, stoppedEvent = false } = {}) {
    const print = report.print || report;
    const stage = String(print.gcode_state || 'IDLE').toUpperCase();
    const rawError = print.print_error;
    const parsedError = typeof rawError === 'string' && /^0x/i.test(rawError)
      ? Number.parseInt(rawError, 16)
      : Number(rawError);
    const hasPrintError = rawError !== undefined
      && rawError !== null
      && String(rawError).trim() !== ''
      && (!Number.isFinite(parsedError) || parsedError !== 0);
    let status = 'idle';
    if (stage === 'RUNNING') status = 'printing';
    else if (stage === 'PAUSE') status = 'paused';
    else if (stage === 'FINISH') status = finishIsComplete ? 'complete' : 'idle';
    // Bambu also uses FAILED when the user deliberately stops a print. Only
    // pair it with an actual error code before presenting it as an alert.
    if (hasPrintError) status = 'error';
    const numeric = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
      ? Number(value)
      : null;
    const packedTemperature = (value) => {
      const packed = numeric(value);
      if (packed === null) return null;
      return {
        current: packed & 0xFFFF,
        target: Math.floor(packed / 0x10000) & 0xFFFF,
      };
    };
    const extruder = print.device?.extruder;
    const extruderState = numeric(extruder?.state);
    const activeNozzleIndex = extruderState === null ? null : (extruderState >> 4) & 0xF;
    const nozzleEntries = Array.isArray(extruder?.info) ? extruder.info : [];
    const activeNozzleEntry = nozzleEntries.find((entry) => numeric(entry?.id) === activeNozzleIndex)
      || (nozzleEntries.length === 1 ? nozzleEntries[0] : null);
    const activeNozzle = packedTemperature(activeNozzleEntry?.temp);
    const packedBed = packedTemperature(print.device?.bed?.info?.temp ?? print.device?.bed_temp);
    const fan = (key, label) => {
      const speed = numeric(print[key]);
      return speed === null ? null : { key, label, on: speed > 0 };
    };
    const laser = isR1(this.config) || (print.device?.type === 2 && !!print.device?.water_cool && !!print.device?.focus_lens);
    const suppliedMessage = print.error_msg || print.message || print.msg || '';
    const common = {
      id: this.config.id,
      name: this.config.name,
      type: 'bambu',
      status,
      message: hasPrintError ? String(suppliedMessage || `${laser ? 'Laser' : 'Printer'} error ${rawError}`) : '',
      attention: stoppedEvent && !hasPrintError ? { type: 'stopped', message: laser ? 'Job stopped' : 'Print stopped' } : null,
      filename: print.subtask_name || print.gcode_file || '',
      progress: numeric(print.mc_percent),
      remainingMinutes: numeric(print.mc_remaining_time),
    };
    if (laser) {
      const fault = coolingFault(print);
      if (fault) {
        common.status = 'error';
        common.coolingFault = fault;
        common.message = fault;
        common.attention = null;
      }
      const water = print.device?.water_cool?.water_tmpr;
      const measuring = stage === 'IDLE' && print.task_info?.task_type === 4
        && print.task_info.task_state === 2 && print.task_2d_measurement?.stg_cur === 90;
      const phase = stage === 'PREPARE' ? 'PREPARING' : measuring ? 'MEASURING' : null;
      if (common.status === 'idle' && phase) {
        common.status = 'printing';
        common.progress = null;
        common.remainingMinutes = null;
      }
      const indicators = [
        ['fan', 'FAN', print.device?.fan],
        ['flow_rate', 'FLOW', print.device?.water_cool?.flow_rate],
      ].filter(([, , value]) => Number.isFinite(value) && value >= 0)
        .map(([key, label, value]) => ({ key, label, on: value > 0 }));
      return { ...common, machine: 'R1', phase, waterTemp: Number.isFinite(water) ? water : null, fans: indicators };
    }
    return {
      ...common,
      tool: status === 'printing' || status === 'paused' ? activeTool(print) : null,
      nozzleTemp: activeNozzle?.current ?? numeric(print.nozzle_temper),
      nozzleTarget: activeNozzle?.target ?? numeric(print.nozzle_target_temper),
      bedTemp: packedBed?.current ?? numeric(print.bed_temper),
      bedTarget: packedBed?.target ?? numeric(print.bed_target_temper),
      fans: [
        fan('cooling_fan_speed', 'PART'),
        fan('big_fan1_speed', 'AUX'),
        fan('big_fan2_speed', 'CHAMBER'),
      ].filter(Boolean),
    };
  }

  disconnect() {
    this.isDisconnecting = true;
    clearTimeout(this.completionTimer);
    clearTimeout(this.telemetryTimer);
    this.completionTimer = null;
    this.telemetryTimer = null;
    this.client?.end(true);
    this.client = null;
    this.hasConnected = false;
    this.hasAuthenticated = false;
    this.hasReceivedTelemetry = false;
    this.lastConnectionCode = null;
    this.latestPrint = {};
    this.hasObservedActiveJob = false;
    this.completionDismissed = false;
  }
}

module.exports = { BambuAdapter };
