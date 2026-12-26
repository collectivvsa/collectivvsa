// The emblems an organizer or co-organizer may wear, a shape and a color, and the marks of the operators and
// of labor organizers, which no member can choose. The server accepts a member's choice only from the organizers' list.

export const ORGANIZER_EMBLEMS = [
  'fist',
  'megaphone',
  'sign',
  'flag',
  'shield',
  'rose',
  'star',
  'sun',
  'bulb',
  'arrow',
] as const;
export type OrganizerEmblem = (typeof ORGANIZER_EMBLEMS)[number];

export const OPERATOR_EMBLEM = 'CollectivvsA';
export const PROFESSIONAL_EMBLEM = 'torch';
export type ConsoleEmblem = typeof OPERATOR_EMBLEM | typeof PROFESSIONAL_EMBLEM;
export type EmblemShape = OrganizerEmblem | ConsoleEmblem;

export function isConsoleEmblem(shape: string): shape is ConsoleEmblem {
  return shape === OPERATOR_EMBLEM || shape === PROFESSIONAL_EMBLEM;
}

export const EMBLEM_COLORS = ['blue', 'cyan', 'lemon', 'lime', 'magenta', 'orange', 'red', 'scarlet', 'violet'] as const;
export type EmblemColor = (typeof EMBLEM_COLORS)[number];

export const EMBLEM_COLOR_HEX: Record<EmblemColor, string> = {
  blue: '#2b6bfe',
  cyan: '#00d4d4',
  lemon: '#ffd500',
  lime: '#3ae459',
  magenta: '#fe2d87',
  orange: '#fe5b1e',
  red: '#fe1e4a',
  scarlet: '#e31b23',
  violet: '#9a4cfe',
};

export const OPERATOR_EMBLEM_COLORS = [
  'blue', 'cyan', 'gold', 'lemon', 'lime', 'magenta', 'orange', 'red', 'violet',
] as const;
export type OperatorEmblemColor = (typeof OPERATOR_EMBLEM_COLORS)[number];

export const OPERATOR_EMBLEM_COLOR_HEX: Record<OperatorEmblemColor, string> = {
  blue: '#2868f8',
  cyan: '#08d8d8',
  gold: '#e8a93a',
  lemon: '#f8d808',
  lime: '#38e858',
  magenta: '#f82888',
  orange: '#f85818',
  red: '#f81848',
  violet: '#9848f8',
};

export const DEFAULT_OPERATOR_EMBLEM_COLOR: OperatorEmblemColor = 'gold';

export const DEFAULT_OPERATOR_EMBLEM_SECONDARY_COLOR: OperatorEmblemColor = 'gold';
export const DEFAULT_PROFESSIONAL_EMBLEM_SECONDARY_COLOR: OperatorEmblemColor = 'orange';

const defaultSecondary = (shape: ConsoleEmblem): OperatorEmblemColor =>
  shape === PROFESSIONAL_EMBLEM ? DEFAULT_PROFESSIONAL_EMBLEM_SECONDARY_COLOR : DEFAULT_OPERATOR_EMBLEM_SECONDARY_COLOR;

export const DEFAULT_EMBLEM: OrganizerEmblem = 'star';
export const DEFAULT_EMBLEM_COLOR: EmblemColor = 'lemon';

export interface ParsedEmblem {
  shape: EmblemShape;
  color: EmblemColor | OperatorEmblemColor;
  secondaryColor?: OperatorEmblemColor;
}

export function parseEmblem(stored: string | null | undefined): ParsedEmblem | null {
  if (!stored) return null;
  const [shape, color, secondary] = stored.split(':');
  if (!shape) return null;
  if (isConsoleEmblem(shape)) {
    return {
      shape,
      color: (OPERATOR_EMBLEM_COLORS as readonly string[]).includes(color ?? '')
        ? (color as OperatorEmblemColor)
        : DEFAULT_OPERATOR_EMBLEM_COLOR,
      secondaryColor: (OPERATOR_EMBLEM_COLORS as readonly string[]).includes(secondary ?? '')
        ? (secondary as OperatorEmblemColor)
        : defaultSecondary(shape),
    };
  }
  if (!(ORGANIZER_EMBLEMS as readonly string[]).includes(shape)) return null;
  return {
    shape: shape as OrganizerEmblem,
    color: (EMBLEM_COLORS as readonly string[]).includes(color ?? '') ? (color as EmblemColor) : DEFAULT_EMBLEM_COLOR,
  };
}

export function formatOperatorEmblem(
  color: OperatorEmblemColor,
  secondary: OperatorEmblemColor = DEFAULT_OPERATOR_EMBLEM_SECONDARY_COLOR,
  shape: ConsoleEmblem = OPERATOR_EMBLEM,
): string {
  return `${shape}:${color}:${secondary}`;
}

export function operatorEmblemColors(stored: string | null | undefined, shape: ConsoleEmblem = OPERATOR_EMBLEM): {
  primary: OperatorEmblemColor;
  secondary: OperatorEmblemColor;
} {
  const [primary, secondary] = (stored ?? '').split(':');
  return {
    primary: operatorEmblemColor(primary),
    secondary: (OPERATOR_EMBLEM_COLORS as readonly string[]).includes(secondary ?? '')
      ? (secondary as OperatorEmblemColor)
      : defaultSecondary(shape),
  };
}

export function operatorEmblem(stored: string | null | undefined): string {
  const { primary, secondary } = operatorEmblemColors(stored);
  return formatOperatorEmblem(primary, secondary);
}

export function professionalEmblem(stored: string | null | undefined): string {
  const { primary, secondary } = operatorEmblemColors(stored, PROFESSIONAL_EMBLEM);
  return formatOperatorEmblem(primary, secondary, PROFESSIONAL_EMBLEM);
}

export function formatOperatorEmblemColors(
  primary: OperatorEmblemColor,
  secondary: OperatorEmblemColor,
): string {
  return `${primary}:${secondary}`;
}

export function operatorEmblemColor(stored: string | null | undefined): OperatorEmblemColor {
  return (OPERATOR_EMBLEM_COLORS as readonly string[]).includes(stored ?? '')
    ? (stored as OperatorEmblemColor)
    : DEFAULT_OPERATOR_EMBLEM_COLOR;
}

export function formatEmblem(shape: OrganizerEmblem, color: EmblemColor): string {
  return `${shape}:${color}`;
}
