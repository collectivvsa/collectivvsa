import { getVouchKeys, type PhoneToken } from '../../api/vouch';
import { saveVouch } from './tokenStore';

const RETURN_KEY = 'cva-membership-verify';

const b64urlEncode = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const b64urlDecode = (value: string): Uint8Array<ArrayBuffer> => {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

const b64Decode = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

async function suiteAndKey(publicKeyB64: string) {
  const { RSABSSA } = await import('@cloudflare/blindrsa-ts');
  const suite = RSABSSA.SHA384.PSS.Randomized();
  const key = await crypto.subtle.importKey('spki', b64Decode(publicKeyB64), { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify']);
  return { suite, key };
}

interface BlindState {
  initiativeId: string;
  epoch: number;
  publicKey: string;
  prepared: string;
  inv: string;
  blindedMessage: string;
}

export interface MembershipRequest {
  initiativeId: string;
  epoch: number;
  blindedMessage: string;
  finish(signature: string): Promise<'saved' | 'error'>;
  keepForReturn(): void;
}

function fromState(state: BlindState): MembershipRequest {
  return {
    initiativeId: state.initiativeId,
    epoch: state.epoch,
    blindedMessage: state.blindedMessage,
    async finish(signature: string) {
      try {
        const { suite, key } = await suiteAndKey(state.publicKey);
        const prepared = b64urlDecode(state.prepared);
        const sig = await suite.finalize(key, prepared, b64urlDecode(signature), b64urlDecode(state.inv));
        if (!(await suite.verify(key, sig, prepared))) return 'error';
        const token: PhoneToken = { epoch: state.epoch, message: state.prepared, signature: b64urlEncode(sig) };
        await saveVouch({ initiativeId: state.initiativeId, kind: 'verify', vouch: token });
        return 'saved';
      } catch {
        return 'error';
      }
    },
    keepForReturn() {
      try {
        sessionStorage.setItem(RETURN_KEY, JSON.stringify(state));
      } catch {
      }
    },
  };
}

export async function prepareMembershipRequest(initiativeId: string): Promise<MembershipRequest> {
  const keys = await getVouchKeys(initiativeId);
  const entry = keys.epochs.filter((e) => e.vouch).sort((a, b) => b.epoch - a.epoch)[0];
  if (!entry?.vouch) throw new Error('no_key');
  const { suite, key } = await suiteAndKey(entry.vouch);
  const prepared = suite.prepare(crypto.getRandomValues(new Uint8Array(32)));
  const blinded = await suite.blind(key, prepared);
  return fromState({
    initiativeId,
    epoch: entry.epoch,
    publicKey: entry.vouch,
    prepared: b64urlEncode(prepared),
    inv: b64urlEncode(blinded.inv),
    blindedMessage: b64urlEncode(blinded.blindedMsg),
  });
}

export function takeReturnedMembershipRequest(): MembershipRequest | null {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return raw ? fromState(JSON.parse(raw) as BlindState) : null;
  } catch {
    return null;
  }
}

export function pendingMembershipInitiative(): string | null {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY);
    return raw ? ((JSON.parse(raw) as BlindState).initiativeId ?? null) : null;
  } catch {
    return null;
  }
}
