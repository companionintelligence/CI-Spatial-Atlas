/** A card of words with things to choose below them. */
import { useEffect, useState } from 'react';
import { CARD_M_PER_PX, drawInfoCard, labelFontReady, type LabelCard } from './labelCard.js';
import { RowCard } from './RowCard.js';
import type { RayInput } from './rayInput.js';

export interface CardAction {
  label: string;
  /** The button on a controller that does the same. */
  button?: string;
  run: () => void;
}

export interface ActionCardProps {
  heading: string;
  lines?: string[];
  actions?: CardAction[];
  rays: RayInput | undefined;
  /** See `RayTarget`. */
  order: number;
  renderOrder: number;
  /** In the pixels the card is laid out in, so that it does not change its size with its words. */
  minWidth?: number;
}

const NO_LINES: string[] = [];
const NO_ACTIONS: CardAction[] = [];
/** The card shows what follows the last of these at its right edge. */
const NOTE = ' · ';

export function ActionCard({
  heading, lines = NO_LINES, actions = NO_ACTIONS, rays, order, renderOrder, minWidth = 0,
}: ActionCardProps) {
  const [card, setCard] = useState<LabelCard | null>(null);
  const labels = actions.map(({ label, button }) => (button ? label + NOTE + button : label));

  // The first one is drawn at once, in whatever typeface there is: an empty view is worse than a plain card.
  const [typeface, setTypeface] = useState(false);
  useEffect(() => {
    let live = true;
    void labelFontReady().then(() => { if (live) setTypeface(true); });
    return () => { live = false; };
  }, []);

  const words = JSON.stringify([heading, lines, labels]);
  useEffect(() => {
    setCard(drawInfoCard(heading, [...lines, ...labels], 900, minWidth,
      [...lines.map(() => 'none'), ...labels.map(() => 'select')]));
    // Redraw on content, not on the arrays' identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, minWidth, typeface]);
  useEffect(() => () => card?.texture.dispose(), [card]);

  if (!card) return null;
  const height = card.height * CARD_M_PER_PX;
  return (
    <RowCard
      card={card}
      width={height * card.aspect}
      height={height}
      rays={rays}
      order={order}
      renderOrder={renderOrder}
      canChoose={(row) => row >= lines.length}
      onChoose={(row) => actions[row - lines.length]?.run()}
    />
  );
}
