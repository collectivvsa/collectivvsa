// Starts downloading the reader's language as soon as the page opens, beside the app's own code.
import { APP_COPY } from './copyFiles';
import { readStored } from './detect';

void APP_COPY[readStored()]().catch(() => undefined);
