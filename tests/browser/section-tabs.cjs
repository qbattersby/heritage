// Check the actual layout after a selection, including the sticky touch hover state.
const assert = require('node:assert/strict');

module.exports = async function checkTabs(group) {
  const active = group.locator('button[aria-pressed=true]');
  await active.hover();
  const layout = await group.evaluate(el => {
    const selected = el.querySelector('button[aria-pressed=true]');
    const buttons = [...el.querySelectorAll('button')];
    const rects = buttons.map(b => b.getBoundingClientRect());
    return {
      clipped: el.scrollWidth > el.clientWidth + 1 || buttons.some(b => b.scrollWidth > b.clientWidth + 1),
      stacked: rects.some(r => Math.abs(r.top - rects[0].top) > 1),
      tooSmall: rects.some(r => r.width < 44 || r.height < 44),
      filled: getComputedStyle(selected).backgroundColor !== 'rgba(0, 0, 0, 0)',
    };
  });
  assert.deepEqual(layout, { clipped: false, stacked: false, tooSmall: false, filled: false });
};
