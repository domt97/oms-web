import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createActivityReporter } from './activity';

const settle = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  let time = 1_000_000;
  const answers: Array<(answered: boolean) => void> = [];
  const reporter = createActivityReporter({ report: () => new Promise((r) => answers.push(r)), everyMs: 300_000, retryMs: 30_000, now: () => time });
  return {
    reporter,
    reports: () => answers.length,
    answer: async (answered: boolean) => {
      answers.at(-1)!(answered);
      await settle();
    },
    pass: (ms: number) => (time += ms),
  };
}

describe('activity of the shopper (BR-USR-17)', () => {
  it('is reported at most every five minutes, and only when something is done', async () => {
    const t = setup();
    t.reporter.active();
    await t.answer(true);
    t.pass(299_999);
    t.reporter.active();
    assert.equal(t.reports(), 1);
    t.pass(3_600_000); // an idle hour alone reports nothing
    await settle();
    assert.equal(t.reports(), 1);
    t.reporter.active();
    assert.equal(t.reports(), 2);
  });
  it('a burst while a report is on its way sends one', () => {
    const t = setup();
    for (let i = 0; i < 50; i++) t.reporter.active();
    assert.equal(t.reports(), 1);
  });
  it('a report without an answer is tried again after half a minute', async () => {
    const t = setup();
    t.reporter.active();
    await t.answer(false);
    t.pass(29_999);
    t.reporter.active();
    assert.equal(t.reports(), 1);
    t.pass(1);
    t.reporter.active();
    assert.equal(t.reports(), 2);
  });
});
