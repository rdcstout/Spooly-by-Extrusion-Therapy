function activeTool(print) {
  const stage = print?.gcode_state;
  if (typeof stage !== 'string' || !['RUNNING', 'PAUSE'].includes(stage.toUpperCase())) return null;
  const slots = print.device?.nozzle?.info;
  if (!Array.isArray(slots) || slots.length > 9) return null;

  // On the observed racks, parked nozzles have ID 16 + slot address.
  // Mounted nozzles retain their slot address but take the head ID.
  const addresses = new Set();
  const mounted = new Map();
  let parked = false;
  for (const slot of slots) {
    const address = slot?.addr_id;
    if (!Number.isInteger(address) || address < 0 || address > 8 || addresses.has(address)) return null;
    addresses.add(address);
    if (slot.id === 16 + address) {
      parked = true;
    } else if ((slot.id === 0 || slot.id === 1) && !mounted.has(slot.id)) {
      mounted.set(slot.id, slot);
    } else {
      return null;
    }
  }
  if (!parked || !mounted.size) return null;

  const state = print.device.extruder?.state;
  let tool;
  if (state == null && mounted.size === 1) {
    tool = mounted.values().next().value;
  } else if (Number.isInteger(state) && state >= 0 && state <= 0xffffffff) {
    tool = mounted.get((state >> 4) & 0xf);
  }
  if (!tool) return null;

  const rgba = tool.color_m;
  const color = typeof rgba === 'string' && /^[0-9a-f]{8}$/i.test(rgba) && !rgba.endsWith('00')
    ? '#' + rgba.slice(0, 6).toUpperCase() : null;
  return { number: tool.addr_id + 1, color };
}

module.exports = { activeTool };
