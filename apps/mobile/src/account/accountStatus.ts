import { createContext, useContext } from "react";

/** Account sign-in state visible to screens without importing `@clerk/expo` (stays false in Clerk-off builds). */
export interface AccountAuthState {
  isLoaded: boolean;
  isSignedIn: boolean;
}

export const AccountAuthContext = createContext<AccountAuthState>({ isLoaded: true, isSignedIn: false });

/** Reads whether the user is signed in to an emberhut.com account; always signed out in builds without the account. */
export function useAccountAuth(): AccountAuthState {
  return useContext(AccountAuthContext);
}
