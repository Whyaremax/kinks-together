const assert = require('node:assert/strict');
const test = require('node:test');
const {prepareInput, validateInput} = require('./core.js');

test('generic restraint equip serializes recipe identity without local inventory objects', () => {
  const payload = {
    name: 'StrongMagicRopeFeet', group: 'ItemFeet', quantity: 1, duration: 1,
    inventoryVariant: undefined, curse: undefined,
    item: {name:'StrongMagicRopeRaw', type:'looserestraint', quantity:10, faction:undefined, curse:undefined},
    container: new Map(),
    events: [{type:'tick', optional:undefined}],
  };
  const expected = {type:'equipRestraintGeneric', data:{name:'StrongMagicRopeFeet',group:'ItemFeet',quantity:1,duration:1}};
  assert.deepEqual(prepareInput('equipRestraintGeneric', payload), expected);
  assert.deepEqual(validateInput(expected), expected);
  assert.equal(payload.item.name, 'StrongMagicRopeRaw');
});

test('generic restraint equip rejects missing and malformed identities', () => {
  for (const name of [undefined, null, '', 7, [], {}, '__proto__', 'A'.repeat(201)]) {
    assert.throws(() => prepareInput('equipRestraintGeneric', {name}), /restraint identity|Invalid name identity/);
    assert.throws(() => validateInput({type:'equipRestraintGeneric',data:name === undefined ? {} : {name}}), /restraint identity|Invalid name identity/);
  }
});

test('ordinary equipment input preserves the existing item identity and event data', () => {
  const data = {name:'RopeFeet',group:'ItemFeet',events:[{type:'tick'}]};
  assert.deepEqual(prepareInput('equip', data), {type:'equip',data});
});
