// Whether this build carries the demo's recorded group, which decides whether the tutorial links to
// the demo. A build without the recording files shows no link.
const files = import.meta.glob('./world/*.json');

export const demoOffered: boolean = Object.keys(files).length > 0;
