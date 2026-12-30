'use strict';
/**
 * Bandeja's background work — a Catalyst Job function.
 *
 * Catalyst's scheduler starts it every few minutes, so invoices, monthly fees
 * and clean-up do not wait for somebody to open the planner. It has no web
 * address: nobody can call it from outside. All the work is `background` in
 * the API function; `api/` here is a copy made by tools/pack.sh, never edited.
 */
const catalyst = require('zcatalyst-sdk-node');
const { background } = require('./api/index.js');

/* Less than the time between two runs, and well inside the 15 minutes a job may take. */
const BUDGET_MS = 8 * 60000;

module.exports = async (jobRequest, context) => {
  try {
    const app = catalyst.initialize(context, { scope: 'admin' });
    const left = parseInt(context.getRemainingExecutionTimeMs(), 10);      // comes as text
    const done = await background(app, left > 0 ? Math.min(BUDGET_MS, Math.max(0, left - 60000)) : BUDGET_MS);
    if (done.errors) context.closeWithFailure(); else context.closeWithSuccess();
  } catch (e) {
    console.error('background run failed:', e && e.message, e && e.stack);
    context.closeWithFailure();
  }
};
