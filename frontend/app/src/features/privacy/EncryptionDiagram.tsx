// Chooses the privacy page's drawings of how the encryption works, from the themes this build carries. A
// build without them shows the page's words alone.
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import type { EncryptionDiagramCopy, EncryptionDiagramName, EncryptionDiagramProps } from '../../themes/art';
import { CARRIED_THEMES, DEFAULT_THEME } from '../../themes/registry';
import type { ThemeDefinition } from '../../themes/types';

export function encryptionDiagramOf(
  carried: readonly ThemeDefinition[],
  defaultTheme: ThemeDefinition,
): ComponentType<EncryptionDiagramProps> | null {
  return [defaultTheme, ...carried].find((theme) => theme.encryptionDiagram)?.encryptionDiagram ?? null;
}

const DRAWN = encryptionDiagramOf(CARRIED_THEMES, DEFAULT_THEME);

export function PrivacyDiagram({ which }: { which: EncryptionDiagramName }) {
  const { t } = useTranslation();
  if (!DRAWN) return null;
  const copy = t(`privacyPage.diagrams.${which}`, { returnObjects: true }) as EncryptionDiagramCopy;
  return <DRAWN which={which} copy={copy} />;
}
