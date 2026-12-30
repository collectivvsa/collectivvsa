// Lets a reading page know that it is shown on top of a form, where it leaves out the invitation to start or
// join a group and the link to the license texts, since both lead away from the form, and its own "← Back".
import { createContext } from 'react';

export const InReadOver = createContext(false);
