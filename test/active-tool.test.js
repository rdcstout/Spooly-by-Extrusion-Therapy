const test = require('node:test');
const assert = require('node:assert/strict');
const { activeTool } = require('../src/active-tool');

function report() {
  return {
    gcode_state: 'RUNNING',
    device: {
      extruder: { state: 1 },
      nozzle: { info: [16, 17, 0, 19, 20].map((id, addr_id) => ({
        id, addr_id, color_m: id === 0 ? '757575FF' : 'FFFFFFFF',
      })) },
    },
  };
}

test('tool number follows the rack address, not array order or head ID', () => {
  const print = report();
  assert.deepEqual(activeTool(print), { number: 3, color: '#757575' });
  const slots = print.device.nozzle.info;
  [slots[0], slots[2]] = [slots[2], slots[0]];
  print.gcode_state = 'PAUSE';
  delete print.device.extruder;
  assert.deepEqual(activeTool(print), { number: 3, color: '#757575' });
});

test('inactive jobs and all-parked racks never advertise an active tool', () => {
  const print = report();
  for (const stage of ['FINISH', 'FAILED', 'IDLE', 'PREPARE', undefined, ['RUNNING'], { toString: null }]) {
    assert.equal(activeTool({ ...print, gcode_state: stage }), null);
  }
  print.device.nozzle.info = Array.from({ length: 9 }, (_, addr_id) => ({ id: 16 + addr_id, addr_id }));
  assert.equal(activeTool(print), null);
  print.device.nozzle.info[8].id = 0;
  assert.deepEqual(activeTool(print), { number: 9, color: null });
});

test('requires rack evidence and rejects malformed or conflicting entries', () => {
  for (const print of [null, undefined, {}, { gcode_state: 'RUNNING' }]) assert.equal(activeTool(print), null);
  const print = report();
  const mounted = { id: 0, addr_id: 2 };
  const parked = { id: 16, addr_id: 0 };
  for (const info of [null, {}, [], [mounted], [mounted, { id: 1, addr_id: 1 }],
    [mounted, parked, null], [mounted, parked, { id: 0, addr_id: 3 }],
    [mounted, parked, { id: 18, addr_id: 2 }], [mounted, parked, { id: 20, addr_id: 3 }],
    ...[null, undefined, false, '', '2', -1, 2.5, 9].map(addr_id => [parked, { id: 0, addr_id }]),
  ]) {
    print.device.nozzle.info = info;
    assert.equal(activeTool(print), null);
  }
});

test('only a valid active head selects between mounted tools', () => {
  const print = report();
  print.device.extruder.state = 17;
  assert.equal(activeTool(print), null);
  print.device.nozzle.info[0].id = 1;
  assert.deepEqual(activeTool(print), { number: 1, color: '#FFFFFF' });
  print.device.extruder.state = 1;
  assert.equal(activeTool(print).number, 3);
  for (const state of [undefined, null, -1, 0xff, 1.2, '1', false, 2 ** 32]) {
    print.device.extruder.state = state;
    assert.equal(activeTool(print), null);
  }
});

test('preserves opaque black and discards transparent or malformed colors', () => {
  const print = report();
  for (const [rgba, color] of [['000000FF', '#000000'], ['ac00deff', '#AC00DE'],
    ['00000000', null], ['ABCDEF00', null], ['GGGGGGFF', null], ['123', null], [undefined, null],
    [12345678, null], ['#123456FF', null]]) {
    print.device.nozzle.info[2].color_m = rgba;
    assert.deepEqual(activeTool(print), { number: 3, color });
  }
});
