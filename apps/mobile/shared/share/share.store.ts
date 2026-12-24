import { create } from 'zustand';

interface ShareState {
  /** Title of the module being captured or shared; null when idle. One at a time, app-wide. */
  active: string | null;
  /** Take the lock; false while another share is in progress. */
  begin: (title: string) => boolean;
  end: () => void;
}

export const useShareStore = create<ShareState>((set, get) => ({
  active: null,
  begin: (title) => {
    if (get().active !== null) return false;
    set({ active: title });
    return true;
  },
  end: () => set({ active: null }),
}));
