const test = require('node:test');
const assert = require('node:assert/strict');
const { roleForTexture } = require('../src/services/packArchive');

test('preview roles recognize Bedrock item textures and legacy item atlases', () => {
  assert.equal(roleForTexture('textures/items/diamond_sword.png'), 'item_diamond_sword');
  assert.equal(roleForTexture('textures/item/apple_golden.png'), 'item_golden_apple');
  assert.equal(roleForTexture('textures/items/items.png'), 'items_sheet');
});

test('preview roles recognize Java-style item and armour textures', () => {
  assert.equal(
    roleForTexture('assets/minecraft/textures/item/diamond_sword.png'),
    'item_diamond_sword',
  );
  assert.equal(
    roleForTexture('assets/minecraft/textures/models/item/diamond_pickaxe.png'),
    'item_diamond_pickaxe',
  );
  assert.equal(
    roleForTexture('assets/minecraft/textures/entity/equipment/humanoid/diamond.png'),
    'armor_diamond_1',
  );
});
