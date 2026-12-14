function normalizeHost(value = '') {
  return String(value).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
}

function canonicalPrinterKey(printer = {}) {
  if (printer.type === 'bambu') {
    const serial = String(printer.serial || '').trim().toUpperCase();
    if (serial) return `bambu:serial:${serial}`;
    const host = normalizeHost(printer.host);
    return host ? `bambu:host:${host}` : null;
  }
  if (printer.type === 'moonraker') {
    const host = normalizeHost(printer.host);
    return host ? `moonraker:${host}:${Number(printer.port) || 7125}` : null;
  }
  return null;
}

function dedupePrinters(printers = []) {
  const seen = new Set();
  return printers.filter((printer) => {
    const key = canonicalPrinterKey(printer);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function samePrinterConfiguration(left = {}, right = {}) {
  const textFields = ['id', 'type', 'name', 'host', 'serial', 'accessCode'];
  if (!textFields.every((field) => String(left[field] ?? '') === String(right[field] ?? ''))) return false;
  if ((left.connection || 'direct') !== (right.connection || 'direct')) return false;
  if (left.type === 'moonraker') return (Number(left.port) || 7125) === (Number(right.port) || 7125);
  return true;
}

// Both observed R1 controllers use this serial family, including Cloud results
// where the discovery model is unavailable. User-assigned names are arbitrary.
function isR1(printer) {
  return printer.model === 'N8' || /^35F[A-Z0-9]{15}$/i.test(String(printer.serial || '').trim());
}

module.exports = { canonicalPrinterKey, dedupePrinters, normalizeHost, samePrinterConfiguration, isR1 };
