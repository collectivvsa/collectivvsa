// The phone's side of a vouch, with RSA blind signatures (RSABSSA, SHA-384, PSS). It blinds two random
// messages, trades the vouch code for their signatures with no session, and checks them before keeping
// them on this device.
import { ApiError } from '../../api/client';
import { getVouchKeys, signVouch, type PhoneToken } from '../../api/vouch';
import { saveVouch } from './tokenStore';

const b64urlEncode = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const b64urlDecode = (value: string): Uint8Array<ArrayBuffer> => {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

const b64Decode = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

export type ScanOutcome = 'saved' | 'expired' | 'used' | 'error';

export function parseVouchFragment(fragment: string): { initiativeId: string; code: string; epoch: number } | null {
  const parts = fragment.replace(/^#/, '').split('.');
  if (parts.length !== 3) return null;
  const [initiativeId, code, epochText] = parts as [string, string, string];
  const epoch = Number(epochText);
  if (!/^[a-z0-9]+$/.test(initiativeId) || !/^[A-Za-z0-9_-]{16,64}$/.test(code) || !Number.isInteger(epoch)) return null;
  return { initiativeId, code, epoch };
}

// The code sits in the link's fragment, after the #, so opening the link does not send it to the server.
export function vouchLink(origin: string, initiativeId: string, code: string, epoch: number): string {
  return `${origin}/v#${initiativeId}.${code}.${epoch}`;
}

// Fetches the group's published keys for the code's epoch without a session. The finished signatures are
// checked against those keys before anything is saved, so a server signing with a key of its own is
// refused.
export async function receiveVouch(initiativeId: string, code: string, epoch: number): Promise<ScanOutcome> {
  try {
    const { RSABSSA } = await import('@cloudflare/blindrsa-ts');
    const suite = RSABSSA.SHA384.PSS.Randomized();
    const keys = await getVouchKeys(initiativeId);
    const entry = keys.epochs.find((e) => e.epoch === epoch);
    if (!entry?.vouch || !entry.joinPass) return 'expired';
    const importKey = (b64: string) =>
      crypto.subtle.importKey('spki', b64Decode(b64), { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify']);
    const [vouchKey, passKey] = await Promise.all([importKey(entry.vouch), importKey(entry.joinPass)]);

    const vouchPrepared = suite.prepare(crypto.getRandomValues(new Uint8Array(32)));
    const passPrepared = suite.prepare(crypto.getRandomValues(new Uint8Array(32)));
    const v = await suite.blind(vouchKey, vouchPrepared);
    const p = await suite.blind(passKey, passPrepared);

    const signed = await signVouch({
      initiativeId,
      code,
      epoch,
      blindedVouch: b64urlEncode(v.blindedMsg),
      blindedPass: b64urlEncode(p.blindedMsg),
    });
    const vouchSig = await suite.finalize(vouchKey, vouchPrepared, b64urlDecode(signed.vouchSignature), v.inv);
    const passSig = await suite.finalize(passKey, passPrepared, b64urlDecode(signed.passSignature), p.inv);
    if (!(await suite.verify(vouchKey, vouchSig, vouchPrepared)) || !(await suite.verify(passKey, passSig, passPrepared))) {
      return 'error';
    }
    const vouch: PhoneToken = { epoch, message: b64urlEncode(vouchPrepared), signature: b64urlEncode(vouchSig) };
    const joinPass: PhoneToken = { epoch, message: b64urlEncode(passPrepared), signature: b64urlEncode(passSig) };
    await saveVouch({ initiativeId, vouch, joinPass });
    return 'saved';
  } catch (err) {
    if (err instanceof ApiError && err.code === 'code_used') return 'used';
    if (err instanceof ApiError && (err.code === 'code_expired' || err.code === 'code_mismatch')) return 'expired';
    return 'error';
  }
}
