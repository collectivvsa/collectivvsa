// Draws the Data tab's sections as folder tabs, in the active theme's drawing. It shows only the section
// names.
import { useCallback } from 'react';
import type { FolderDrawerProps } from '../../themes/art';
import { useActiveTheme } from '../../themes/store';
import type { ShelfGrid } from './shelfGrid';

const SECTION_TAB_PREFIX = 'data-';

export function dataSectionTabKey(key: string): string {
  return SECTION_TAB_PREFIX + key;
}

export function FolderDrawer<T extends string>({
  tab,
  onChange,
  tabs,
  ...rest
}: Omit<FolderDrawerProps, 'tab' | 'onChange' | 'tabs'> & { tab: T; onChange: (tab: T) => void; tabs: [T, string][] }) {
  const { art } = useActiveTheme();
  return (
    <art.FolderDrawer
      tab={dataSectionTabKey(tab)}
      onChange={(key) => onChange(key.slice(SECTION_TAB_PREFIX.length) as T)}
      tabs={tabs.map(([key, label]): [string, string] => [dataSectionTabKey(key), label])}
      {...rest}
    />
  );
}

export function useFolderColor(): (index: number, total: number, shelf?: ShelfGrid) => string {
  const theme = useActiveTheme();
  return useCallback((index, total, shelf) => theme.folderColor(index, total, shelf), [theme]);
}
