import { afterEach, describe, expect, it } from 'vitest';
import {
  closeHarness,
  createHarness,
  HealingHarness,
  setHtml,
} from '../helpers';

describe('review regressions', () => {
  let harness: HealingHarness | undefined;

  afterEach(async () => {
    if (harness) {
      await closeHarness(harness);
      harness = undefined;
    }
  });

  it('resolves getByLabel and RegExp getByPlaceholder in a real browser', async () => {
    harness = await createHarness({}, 'shorthand');
    await setHtml(
      harness.page,
      `<label for="email">Email</label><input id="email" />
       <input placeholder="Search docs" />`
    );

    await expect(harness.healable.getByLabel('Email').count()).resolves.toBe(1);
    await expect(harness.healable.getByPlaceholder(/search/i).count()).resolves.toBe(1);
    await harness.healable.getByLabel(/email/i).fill('user@example.com');
    expect(await harness.page.locator('#email').inputValue()).toBe('user@example.com');
  });

  it('heals React useId selectors and Tailwind class selectors to valid unique CSS', async () => {
    harness = await createHarness({ fastHeal: true }, 'css');
    await setHtml(
      harness.page,
      `<form>
         <input id=":r0:" name="first" />
         <div class="hover:bg-blue-500"><span data-role="save">Save</span></div>
       </form>`
    );
    await harness.healable.locator('#\\:r0\\:').fill('Ada');
    await harness.healable.locator('[data-role="save"]').click();

    await setHtml(
      harness.page,
      `<form>
         <input id=":r1:" name="first" />
         <div class="hover:bg-blue-500"><span data-role="save-new">Save</span></div>
       </form>`
    );

    await harness.healable.locator('#\\:r0\\:').fill('Grace');
    await harness.healable.locator('[data-role="save"]').click();

    for (const event of harness.healable.getEvents()) {
      expect(event.healed).toBe(true);
      expect(event.healedSelector).toBeTruthy();
      expect(await harness.page.locator(event.healedSelector!).count()).toBe(1);
    }
  });

  it('does not heal absence queries onto a remaining sibling', async () => {
    harness = await createHarness({ fastHeal: true }, 'absence');
    await setHtml(
      harness.page,
      `<div id="deleted-row">Row A</div><div id="kept-row">Row B</div>`
    );
    await harness.healable.locator('#deleted-row').click();

    await setHtml(harness.page, `<div id="kept-row">Row B</div>`);
    await expect(harness.healable.locator('#deleted-row').count()).resolves.toBe(0);
    await expect(harness.healable.locator('#deleted-row').isVisible()).resolves.toBe(false);
    expect(harness.healable.getEvents()).toHaveLength(0);
  });

  it('waits for a slow original element instead of healing to a similar node', async () => {
    harness = await createHarness({ timeout: 2000, probeTimeout: 150, healGraceTimeout: 1000 }, 'slow original');
    await setHtml(harness.page, `<button id="target-btn" type="button">Continue</button>`);
    await harness.healable.locator('#target-btn').click();

    await setHtml(
      harness.page,
      `<button id="other-btn" type="button">Continue</button><div id="root"></div>`
    );
    await harness.page.evaluate(() => {
      setTimeout(() => {
        const button = document.createElement('button');
        button.id = 'target-btn';
        button.type = 'button';
        button.textContent = 'Continue';
        document.getElementById('root')!.appendChild(button);
      }, 600);
    });

    await harness.healable.locator('#target-btn').click();
    expect(harness.healable.getEvents()).toHaveLength(0);
    expect(await harness.page.locator('#target-btn').count()).toBe(1);
  });

  it('rethrows strict-mode violations instead of treating them as missing', async () => {
    harness = await createHarness({}, 'strict');
    await setHtml(
      harness.page,
      `<button class="dup">One</button><button class="dup">Two</button>`
    );
    await expect(harness.healable.locator('.dup').click()).rejects.toThrow(/strict mode violation/i);
  });

  it('finds candidates beyond the first 200 nodes and inside open shadow roots', async () => {
    harness = await createHarness({ fastHeal: true }, 'coverage');
    const buttons = Array.from(
      { length: 220 },
      (_, i) => `<button id="b${i}" type="button">Btn ${i}</button>`
    ).join('');
    await setHtml(
      harness.page,
      `${buttons}<button id="late-target" type="button">Unique Target</button><div id="host"></div>`
    );
    await harness.page.evaluate(() => {
      document.getElementById('host')!.attachShadow({ mode: 'open' }).innerHTML =
        '<button id="shadow-btn" type="button">Shadow Action</button>';
    });

    await harness.healable.locator('#late-target').click();
    await harness.healable.locator('#shadow-btn').click();

    await setHtml(
      harness.page,
      `${buttons}<button id="late-target-renamed" type="button">Unique Target</button><div id="host"></div>`
    );
    await harness.page.evaluate(() => {
      document.getElementById('host')!.attachShadow({ mode: 'open' }).innerHTML =
        '<button id="shadow-btn-new" type="button">Shadow Action</button>';
    });

    await harness.healable.locator('#late-target').click();
    await harness.healable.locator('#shadow-btn').click();
    expect(harness.healable.getEvents().every((event) => event.healed)).toBe(true);
  });

  it('re-resolves a stored locator after navigation', async () => {
    harness = await createHarness({}, 'pom cache');
    await setHtml(harness.page, `<button id="save" type="button">Save</button>`);
    const save = harness.healable.locator('#save');
    await save.click();
    await setHtml(harness.page, `<button id="save" type="button">Save again</button>`);
    await expect(save.innerText()).resolves.toBe('Save again');
  });
});
