// The demo's clock: it starts at the moment the group was recorded and runs on from the visitor's arrival,
// so every date and countdown in the demo agrees with the recorded group.

export function startDemoClock(capturedAt: string): void {
  const RealDate = Date;
  const offset = RealDate.now() - new RealDate(capturedAt).getTime();
  if (!Number.isFinite(offset)) return;

  class DemoDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() - offset);
      else super(...(args as [string | number | Date]));
    }

    static now(): number {
      return RealDate.now() - offset;
    }
  }

  globalThis.Date = DemoDate as DateConstructor;
}
