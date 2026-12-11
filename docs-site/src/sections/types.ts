import type { ReactNode } from 'react';

export interface Section {
  id: string;
  group: string;
  title: string;
  icon: string;
  /** Extra words for the sidebar search. */
  keywords?: string;
  lead?: string;
  body: ReactNode;
}
