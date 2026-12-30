import { createContext, useContext } from 'react';

export type NavParams = Record<string, string>;
export interface Nav {
  page: string;
  params: NavParams;
  go: (page: string, params?: NavParams) => void;
}

export const NavContext = createContext<Nav>({ page: 'home', params: {}, go: () => undefined });
export const useNav = () => useContext(NavContext);
