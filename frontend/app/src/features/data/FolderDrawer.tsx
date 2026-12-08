// Draws the Data tab's sections as folder tabs, in the active theme's drawing. It shows only the section
// names.
import { useCallback } from 'react';
import type { FolderDrawerProps } from '../../themes/art';
import { useActiveTheme } from '../../themes/store';
import type { ShelfGrid } from './shelfGrid';

export function FolderDrawer<T extends string>({
  tab,
  onChange,
  tabs,
  ...rest
}: Omit<FolderDrawerProps, 'tab' | 'onChange' | 'tabs'> & { tab: T; onChange: (tab: T) => void; tabs: [T, string][] }) {
  const { art } = useActiveTheme();
  return <art.FolderDrawer tab={tab} onChange={(key) => onChange(key as T)} tabs={tabs} {...rest} />;
}

export function useFolderColor(): (index: number, total: number, shelf?: ShelfGrid) => string {
  const theme = useActiveTheme();
  return useCallback((index, total, shelf) => theme.folderColor(index, total, shelf), [theme]);
}
