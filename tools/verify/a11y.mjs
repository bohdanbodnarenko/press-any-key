import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectHooks, open, readState, standalone, viewports, withPage, writeJson } from './common.mjs';

function focus(page) {
  return page.evaluate(() => {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    if (!element || element === document.body) return null;
    const selectors = [];
    for (let node = element; node?.nodeType === 1; node = node.parentElement ?? node.getRootNode().host) {
      const siblings = Array.from(node.parentNode?.children ?? []);
      selectors.unshift(`${node.localName}:nth-child(${siblings.indexOf(node) + 1})`);
    }
    const labels = element.getAttribute('aria-labelledby')?.trim().split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim()).filter(Boolean);
    const styles = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      path: selectors.join(' > '), tag: element.localName, role: element.getAttribute('role'), id: element.id || null,
      label: labels?.join(' ') || element.getAttribute('aria-label') || element.labels?.[0]?.textContent?.trim() || element.innerText?.trim() || element.getAttribute('title') || null,
      focusVisible: element.matches(':focus-visible'), outline: `${styles.outlineWidth} ${styles.outlineStyle} ${styles.outlineColor}`,
      onScreen: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth
    };
  });
}

async function walk(page, tabKey) {
  const steps = [];
  const seen = new Set();
  let end = 'Stopped at the 40-step cap';
  for (let index = 0; index < 40; index++) {
    await page.keyboard.press(tabKey);
    const active = await focus(page);
    steps.push({ key: tabKey, focus: active });
    if (active) {
      if (seen.has(active.path)) {
        end = 'Focus returned to a previously visited target';
        break;
      }
      seen.add(active.path);
    } else if (steps.length > 1 && !steps.at(-2).focus) {
      end = 'Two consecutive Tabs produced no document focus';
      break;
    }
  }
  const reverse = `Shift+${tabKey}`;
  await page.keyboard.press(reverse);
  steps.push({ key: reverse, focus: await focus(page) });
  if (!steps.at(-1).focus) {
    await page.keyboard.press(reverse);
    steps.push({ key: reverse, focus: await focus(page) });
  }
  return { tabKey, steps, distinctTargets: seen.size, end };
}

async function activation(page) {
  const steps = [];
  for (const key of ['Enter', 'Escape', 'Home', 'Space']) {
    const before = await readState(page);
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    steps.push({ key, focus: await focus(page), before, after: await readState(page) });
  }
  return steps;
}

export async function a11y(options) {
  const runs = [];
  for (const viewport of viewports) {
    runs.push(await withPage(options, viewport, async page => {
      await open(page, options.url);
      const { note } = await inspectHooks(page);
      const treeFile = `accessibility-${viewport.width}x${viewport.height}.yml`;
      const tree = await page.locator('body').ariaSnapshot();
      await writeFile(join(options.out, treeFile), tree ? `${tree}\n` : '# The body exposed no ARIA snapshot nodes.\n');
      const defaultWalk = await walk(page, 'Tab');
      await page.reload({ waitUntil: 'commit' });
      await inspectHooks(page);
      const allControlsWalk = await walk(page, 'Alt+Tab');
      return { viewport, treeFile, hasTree: Boolean(tree), walks: [defaultWalk, allControlsWalk], keys: await activation(page), note };
    }));
  }
  return writeJson(options.out, 'a11y', { runs });
}

await standalone(import.meta.url, 'a11y', a11y);
