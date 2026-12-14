const test = require('node:test');
const assert = require('node:assert/strict');
const { BambuAdapter } = require('../src/adapters/bambu');
const { printerStatusLabel } = require('../src/status-label');
const { filterReport } = require('../src/bambu-fallback');

test('tool changes, deltas, partial racks, job changes and explicit clears', () => {
  const adapter = new BambuAdapter({});
  const send = print => adapter.processReport(filterReport({ print }));
  const rack = n => ({ nozzle: { info: Array.from({ length: 5 }, (_, addr_id) =>
    ({ addr_id, id: n === addr_id ? 0 : 16 + addr_id, color_m: '757575FF' })) } });
  assert.equal(send({ gcode_state: 'RUNNING', subtask_name: 'a', device: rack(2) }).tool.number, 3);
  assert.equal(send({ mc_percent: 20, device: { nozzle: { hc: 31 } } }).tool.number, 3);
  assert.equal(send({ device: rack(-1) }).tool, null);
  assert.equal(send({ device: rack(4) }).tool.number, 5);
  assert.equal(send({ subtask_name: 'b' }).tool, null);
  send({ device: rack(2) });
  assert.equal(send({ device: null }).tool, null);
  send({ device: rack(2) });
  assert.equal(send({ gcode_state: 'FINISH' }).tool, null);
  assert.equal(send({ gcode_state: 'RUNNING' }).tool, null);
  adapter.disconnect();
});

test('R1 uses reported coolant and job data only, including partial Cloud reports', () => {
  const adapter = new BambuAdapter({ serial: '35F000000000000000', name: 'Workshop' });
  const send = print => adapter.processReport(filterReport({ print }));
  const idle = send({ gcode_state: 'IDLE', nozzle_temper: 0, bed_temper: 0,
    cooling_fan_speed: 0, device: { water_cool: { water_tmpr: 21.58 }, laser: { power: 55 } } });
  assert.equal(idle.machine, 'R1');
  assert.equal(idle.nozzleTemp, undefined);
  assert.equal(idle.bedTemp, undefined);
  assert.deepEqual(idle.fans, []);
  const running = send({ gcode_state: 'RUNNING', mc_percent: 42, mc_remaining_time: 6, device: { water_cool: { state: 1 } } });
  assert.equal(running.waterTemp, 21.58);
  assert.equal(printerStatusLabel(running), 'RUNNING · 42% · 6m left');
  assert.equal(send({ device: null }).waterTemp, null);
  assert.equal(printerStatusLabel(send({ gcode_state: 'FAILED', print_error: 0 })), 'JOB STOPPED');
  adapter.disconnect();
});

for (const [mode, route] of [['Local', value => value], ['Cloud', filterReport]]) {
  test('R1 ' + mode + ' fan and flow follow independent readings, including cooldown', () => {
    const adapter = new BambuAdapter({ model: 'N8' });
    const read = print => adapter.processReport(route({ print })).fans.map(f => [f.label, f.on]);
    assert.deepEqual(read({ device: { fan: 0, water_cool: { flow_rate: 0 } } }), [['FAN', false], ['FLOW', false]]);
    assert.deepEqual(read({ gcode_state: 'RUNNING', device: { water_cool: { flow_rate: 1391 } } }), [['FAN', false], ['FLOW', true]]);
    assert.deepEqual(read({ device: { fan: 1600 } }), [['FAN', true], ['FLOW', true]]);
    assert.deepEqual(read({ gcode_state: 'FINISH' }), [['FAN', true], ['FLOW', true]]);
    assert.deepEqual(read({ device: { water_cool: { flow_rate: 0 } } }), [['FAN', true], ['FLOW', false]]);
    assert.deepEqual(read({ device: { fan: null, water_cool: { flow_rate: -1 } } }), []);
    assert.deepEqual(read({ device: { fan: false, water_cool: { flow_rate: '' } } }), []);
    adapter.disconnect();
  });
}

test('R1 measurement is distinct from a running job and clears on task completion', () => {
  const adapter = new BambuAdapter({ serial: '35F000000000000000' });
  const send = print => printerStatusLabel(adapter.processReport(filterReport({ print })));
  assert.equal(send({ gcode_state: 'IDLE', mc_percent: 100, task_info: { task_type: 4, task_state: 0 },
    task_2d_measurement: { stg_cur: 90 } }), 'IDLE');
  assert.equal(send({ task_info: { task_state: 2 } }), 'MEASURING');
  assert.equal(adapter.latest.status, 'printing');
  assert.equal(adapter.latest.progress, null);
  assert.equal(adapter.hasObservedActiveJob, false);
  assert.equal(send({ task_info: { task_state: 7 } }), 'IDLE');
  assert.equal(send({ gcode_state: 'PREPARE', task_info: { task_type: 2, task_state: 2 } }), 'PREPARING');
  assert.equal(adapter.latest.status, 'printing');
  assert.equal(adapter.hasObservedActiveJob, false);
  assert.equal(send({ gcode_state: 'RUNNING' }), 'RUNNING');
  assert.equal(send({ mc_percent: 7, mc_remaining_time: 0 }), 'RUNNING · 7%');
  assert.equal(send({ mc_percent: 100, gcode_state: 'FINISH' }), 'COMPLETE');
  adapter.disconnect();
});

test('R1 shows live state rather than the planned operations', () => {
  const a = new BambuAdapter({ model: 'N8' });
  for (const ids of [[102], [104], [102, 104]]) {
    const print = { gcode_state: 'RUNNING', mc_percent: 42, mc_remaining_time: 24,
      '2D': { bs: { bi: [{ proc_list: ids }] } } };
    assert.equal(printerStatusLabel(a.processReport(filterReport({ print }))), 'RUNNING · 42% · 24m left');
  }
});

test('Cloud clears R1 measurement data', () => {
  const a = new BambuAdapter({ model: 'N8' });
  for (const key of ['task_info', 'task_2d_measurement']) {
    a.processReport({ print: { task_info: { task_type: 4, task_state: 2 }, task_2d_measurement: { stg_cur: 90 } } });
    assert.equal(printerStatusLabel(a.processReport(filterReport({ print: { [key]: null } }))), 'IDLE');
  }
});

test('R1 cooling faults override running, pause and cancellation and clear on explicit empty report', () => {
  for (const route of [value => value, filterReport]) {
    const a = new BambuAdapter({ model: 'N8' });
    const send = print => a.processReport(route({ print }));
    for (const [i, label] of ['TEMP SENSOR ERROR', 'TEMP SENSOR ERROR', 'COOLANT TOO HOT', 'LOW COOLANT', 'LOW COOLANT FLOW'].entries()) {
      send({ gcode_state: 'RUNNING' });
      const fault = send({ gcode_state: 'FAILED', hms: [{ attr: 0x0300ae00, code: 0x10001 + i }] });
      assert.equal(fault.status, 'error');
      assert.equal(fault.attention, null);
      assert.equal(printerStatusLabel(send({ gcode_state: 'PAUSE' })), label);
      assert.equal(send({ hms: [] }).status, 'paused');
    }
    assert.equal(printerStatusLabel(send({ print_error: 0x050040c6 })), 'LOW COOLANT');
    assert.equal(send({ print_error: 0, hms: [null, {}] }).status, 'paused');
    assert.equal(printerStatusLabel(send({ hms: [{ attr: 0x05fc0000, code: 0x30011 }] })), 'LOW COOLANT FLOW');
    assert.equal(send({ hms: [], print_error: 123 }).status, 'error');
  }
});

test('R1 errors take priority and completion returns to the running printer', async () => {
  const { aggregatePrinters, completionFallbackStatus } = require('../src/state');
  const a = new BambuAdapter({ serial: '35F000000000000000', completionHoldMs: 15 });
  const fleet = () => [a.latest, { name: 'P3C', status: 'printing' }];
  a.processReport({ print: { gcode_state: 'PREPARE', print_error: 123 } });
  assert.equal(printerStatusLabel(a.latest), 'ERROR');
  assert.equal(aggregatePrinters(fleet()).status, 'error');
  a.processReport({ print: { gcode_state: 'RUNNING', print_error: 0 } });
  a.processReport({ print: { gcode_state: 'FINISH' } });
  assert.equal(aggregatePrinters(fleet()).status, 'complete');
  assert.equal(completionFallbackStatus(fleet()), 'printing');
  await new Promise(resolve => setTimeout(resolve, 35));
  a.processReport({ print: { gcode_state: 'FINISH' } });
  assert.equal(aggregatePrinters(fleet()).source.name, 'P3C');
  a.disconnect();
});

test('a name or laser block alone does not turn a printer into a laser', () => {
  const a = new BambuAdapter({ name: 'R1' });
  const state = a.processReport({ print: { device: { laser: {} }, nozzle_temper: 212 } });
  assert.equal(state.nozzleTemp, 212);
  assert.equal(state.machine, undefined);
});
