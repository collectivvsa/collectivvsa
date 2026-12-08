// The look shared by the mode buttons of every chat's composer. Visual only.
export function composerModeButtonClass(active: boolean): string {
  return `font-body text-sm px-3 py-1.5 rounded-md cursor-pointer border ${
    active ? 'border-gold bg-gold/15 text-gold' : 'border-border text-muted'
  }`;
}
