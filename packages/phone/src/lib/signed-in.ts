// Whether the phone may ask the house for anything that needs a session. Before the login gate is passed, such a request only comes back 401.
import { getState } from '../aerie/store';

/** Signed in, or no password is set (the house said so): the auth check has finished and either says yes or says none is needed. */
export function signedInFrom(auth: { checking: boolean; authenticated: boolean; required: boolean }): boolean {
  return !auth.checking && (auth.authenticated || !auth.required);
}

export const isSignedIn = (): boolean => signedInFrom(getState().auth);
