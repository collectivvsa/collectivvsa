// The shape of the handoff packet's worksheet: its sections, prompts and blank lines, printed empty.
export interface WorksheetFieldDef {
  key: string;
  lines?: number;
}

export interface WorksheetSectionDef {
  key: string;
  note?: boolean;
  fields: WorksheetFieldDef[];
}

export const WORKSHEET_SECTIONS: WorksheetSectionDef[] = [
  { key: 'contact', note: true, fields: [{ key: 'name' }, { key: 'reach' }, { key: 'times' }] },
  {
    key: 'employer',
    fields: [{ key: 'name' }, { key: 'owner' }, { key: 'sites', lines: 2 }, { key: 'sector' }, { key: 'business' }],
  },
  {
    key: 'workforce',
    fields: [
      { key: 'total' },
      { key: 'unit' },
      { key: 'structure', lines: 2 },
      { key: 'mix' },
      { key: 'languages' },
      { key: 'turnover' },
      { key: 'excluded' },
    ],
  },
  {
    key: 'committee',
    fields: [{ key: 'size' }, { key: 'spread' }, { key: 'support' }, { key: 'reach', lines: 2 }],
  },
  { key: 'issues', fields: [{ key: 'top', lines: 3 }, { key: 'trigger', lines: 2 }, { key: 'pay' }] },
  {
    key: 'employerResponse',
    fields: [{ key: 'signals', lines: 2 }, { key: 'discipline', lines: 2 }, { key: 'management' }],
  },
  { key: 'timeline', fields: [{ key: 'howLong' }, { key: 'deadlines', lines: 2 }] },
  { key: 'goals', fields: [{ key: 'path' }, { key: 'help', lines: 2 }, { key: 'questions', lines: 3 }] },
];
