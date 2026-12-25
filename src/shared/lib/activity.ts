export interface ActivityReporter {
  /** The user just did something. */
  active(): void;
}

/**
 * Tells the server that the user is there: with the first thing they do once `everyMs` have passed since the last answer,
 * or `retryMs` since a failure (`report` gives false). One report at a time and no timer, so an idle page reports nothing.
 */
export function createActivityReporter(options: { report: () => Promise<boolean>; everyMs: number; retryMs: number; now?: () => number }): ActivityReporter {
  const now = options.now ?? Date.now;
  let notBefore = 0;
  let reporting = false;
  return {
    active() {
      if (reporting || now() < notBefore) return;
      reporting = true;
      void options
        .report()
        .catch(() => false)
        .then((answered) => {
          notBefore = now() + (answered ? options.everyMs : options.retryMs);
          reporting = false;
        });
    },
  };
}
