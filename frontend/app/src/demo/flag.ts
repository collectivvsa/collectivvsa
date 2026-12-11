// Whether this page is the demo, which runs the app on a recorded group in the visitor's browser.
let demo = false;

export function isDemo(): boolean {
  return demo;
}

export function enterDemoMode(): void {
  demo = true;
}
