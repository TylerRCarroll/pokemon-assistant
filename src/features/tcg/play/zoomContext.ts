// The card pop-up's context: any card on the board asks for it with useZoom() (see Zoom.tsx)
import { createContext, useContext, type ReactNode } from 'react';
import type { Player, Slot, Spot, Uid } from '../../../tcg/sim/types';

export interface ZoomRequest {
  uid: Uid;
  /** the Pokémon in play this card is (or is attached to), for damage and attachments */
  inPlay?: { slot: Slot; owner: Player; spot: Spot };
  /** buttons under the card; `close` shuts the pop-up */
  controls?: (close: () => void) => ReactNode;
}

export const ZoomContext = createContext<(z: ZoomRequest) => void>(() => undefined);
export const useZoom = () => useContext(ZoomContext);
