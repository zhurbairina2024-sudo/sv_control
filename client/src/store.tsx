import { createContext, useContext } from 'react';

export type AppState = any;

export type AppContextValue = {
  state: AppState | null;
  period: string;
  setPeriod: (p: string) => void;
  refresh: () => Promise<void>;
  dataVersion: number;
};

export const AppContext = createContext<AppContextValue>({
  state: null,
  period: '',
  setPeriod: () => {},
  refresh: async () => {},
  dataVersion: 0,
});

export function useApp(): AppContextValue {
  return useContext(AppContext);
}
