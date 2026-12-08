// The ids that tie each tab to its panel, so screen readers can tell which panel a tab opens.
export function tabId(key: string): string {
  return `tab-${key}`;
}

export function tabPanelId(key: string): string {
  return `tabpanel-${key}`;
}
