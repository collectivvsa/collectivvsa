// Decides which writes by an organizer or co-organizer reset the group's inactivity clock. Reading does
// not count, and nor do the writes the app makes by itself while open, such as fetching or renewing keys.
import { isReadArrivingAsPost } from './policyAcceptanceGate.js';

// The writes an organizer's app makes by itself (keys asked for, kept, made, renewed or answered, its
// memory of keys and its sealed name, and old history sealed again), which never reset the clock.
const APP_UPKEEP: Readonly<Record<string, string>> = {
  'PUT /initiatives/:id/group-keys/advance-request': 'asking ahead for the next group key, on every load (v3.17)',
  'PUT /initiatives/:id/group-keys/mine': "the lead's app keeping its own copies of the group keys",
  'POST /initiatives/:id/group-keys': 'the first group key, made by the app when the group has none (creating the group counts by itself)',
  'POST /initiatives/:id/group-keys/epochs': 'a renewed group key, made by the app',
  'POST /initiatives/:id/group-keys/requests/:rid': "answering a member's app that asked for the group key",
  'PUT /initiatives/:id/room-keys/advance-request': "asking ahead for the next room key, on every load (v3.17)",
  'POST /initiatives/:id/room-keys': 'the first room key, made by the app',
  'POST /initiatives/:id/room-keys/epochs': 'a renewed room key, made by the app',
  'POST /initiatives/:id/room-keys/request': 'asking for a newer room key this app does not hold',
  'PUT /initiatives/:id/verified-keys/advance-request': 'asking ahead for the next verified key, on every load (v3.17)',
  'POST /initiatives/:id/verified-keys': 'the first verified key, made by the app',
  'POST /initiatives/:id/verified-keys/epochs': 'a renewed verified key, made by the app',
  'POST /initiatives/:id/verified-keys/restart': 'a fresh verified key, made by the app when no lead holds one (no button)',
  'POST /initiatives/:id/verified-keys/lead-request': 'asking the team for the verified key as a lead',
  'POST /initiatives/:id/verified-keys/request': 'asking for a newer verified key this app does not hold',
  'POST /initiatives/:id/team-keys': 'keeping the team key current',
  'POST /initiatives/:id/team-keys/:epoch/second-half': 'the team key\'s second kind of key, added by the app to one that has none',
  'PUT /initiatives/:id/team-signing-key': "the app's signing key, made the first time it is needed",
  'PUT /initiatives/:id/team-write-state': "whether this app can write to the team yet (a member's app only, never a lead's)",
  'PUT /initiatives/:id/known-keys': "the app's memory of the keys handles write with",
  'PUT /initiatives/:id/me/username-sealed': 'the name sealed by the app, after a sign-in or a change of key',
  'POST /initiatives/:id/history': 'old messages re-sealed by the app',
  'POST /initiatives/:id/history/team': "old organizing-team messages re-sealed by the app",
  'POST /initiatives/:id/history/documents': 'old documents re-sealed by the app',
  'POST /initiatives/:id/history/document-announcements': 'old document announcements re-sealed by the app',
  'POST /initiatives/:id/history/suggestions': 'old document suggestions re-sealed by the app',
  'POST /initiatives/:id/history/fields': "the group's old details re-sealed by the app",
  'POST /initiatives/:id/history/own-bookmarks': "the lead's own old bookmark names re-sealed by the app",
  'POST /initiatives/:id/history/own-labels': "the lead's own old labels re-sealed by the app",
  'POST /initiatives/:id/history/blocklist-labels': 'old blocklist labels re-sealed by the app',
  'POST /initiatives/:id/history/done': 'saying the history is all sealed',
};

// Key routes that do count, because a person's own step goes through them, such as starting a key afresh
// or confirming that a key's words match.
const COUNTED_ON_PURPOSE: Readonly<Record<string, string>> = {
  'POST /initiatives/:id/group-keys/restart': 'a lead pressing "start fresh" when nobody holds the group key',
  'POST /initiatives/:id/room-keys/restart': 'a lead pressing "start fresh" when nobody holds the room key',
  'POST /initiatives/:id/key-confirmations': 'a lead tapping "They match" after comparing words',
  'POST /initiatives/:id/group-keys/request': "typing the group's words to get its key, and also the app's own ask",
  'POST /initiatives/:id/room-keys/hand-overs': "giving the room key after comparing words, and also the app's answers",
  'PUT /initiatives/:id/room-keys/mine': "keeping the room key after checking its words, and also the app's own copies",
  'POST /initiatives/:id/verified-keys/hand-overs': "giving the verified key after comparing words, and also the app's answers",
  'PUT /initiatives/:id/verified-keys/mine': "keeping the verified key after checking its words, and also the app's own copies",
};

// Any write counts, even to an unknown route, unless it is a read sent as POST or on the upkeep list.
export function countsAsLeadActivity(method: string, routePattern: string | undefined): boolean {
  if (isReadArrivingAsPost(method, routePattern)) return false;
  if (routePattern === undefined) return true;
  return APP_UPKEEP[`${method.toUpperCase()} ${routePattern}`] === undefined;
}

export function appUpkeepRoutes(): string[] {
  return Object.keys(APP_UPKEEP);
}

export function appUpkeepReason(method: string, routePattern: string): string | undefined {
  return APP_UPKEEP[`${method.toUpperCase()} ${routePattern}`];
}

export function countedOnPurposeRoutes(): string[] {
  return Object.keys(COUNTED_ON_PURPOSE);
}
