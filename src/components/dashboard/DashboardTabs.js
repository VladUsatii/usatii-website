'use client';

import {createContext, useContext} from 'react';

export const DashboardTabsContext = createContext({activeTab:'overview', tabOptions:[]});
export function useDashboardTabs() {
  return useContext(DashboardTabsContext);
}
