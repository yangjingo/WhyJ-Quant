import { isDeepStrictEqual } from "node:util";
import type { ContentBlock, ToolActivity, Turn } from "../../types/workbench.ts";
import { redactModelText } from "../workbench/redaction.ts";

type Slot = { id: string; text: string } | { id: string; toolCallId: string };

/** The model sends cumulative message updates. Replace only its open suffix. */
export class ReplyBlocks {
  slots: Slot[] = [];
  private closed = 0;
  hasText = false;

  update(content: readonly { type: string; text?: string; id?: string }[], done: boolean) {
    this.slots.length = this.closed;
    let text = "";
    for (const part of content) {
      if (part.type === "toolCall" && part.id) this.slots.push({ id: "g" + part.id, toolCallId: part.id });
      if (part.type !== "text" || !part.text) continue;
      const last = this.slots.at(-1);
      if (this.slots.length > this.closed && last && "text" in last) last.text += part.text;
      else this.slots.push({ id: "m" + this.slots.length, text: (this.hasText && !text ? "\n\n" : "") + part.text });
      text += part.text;
    }
    if (done) { this.closed = this.slots.length; this.hasText ||= !!text; }
    return text;
  }

  finish(note: string, keep: readonly Slot[] = this.slots) {
    if (note) this.slots = [...keep, { id: "note" + keep.length, text: (keep.some(slot => "text" in slot) ? "\n\n" : "") + note }];
  }
}

/** Keep tool positions private until a registered projection exists. Redact the
 * combined text first, so a credential split across slots cannot escape. */
export function projectBlocks(slots: readonly Slot[], old: Turn, activity: readonly ToolActivity[], secrets: readonly string[], revision: number, streaming = false) {
  const previous = new Map(old.blocks.map(block => [block.id, block]));
  const blocks: ContentBlock[] = [];
  const raw = secrets.length ? slots.map(slot => "text" in slot ? slot.text : "").join("") : "";
  const visible = raw && redactModelText(raw, secrets, streaming);
  let offset = 0, written = 0;
  const cards = (items?: readonly ToolActivity[]) => new Map(items?.map(item => [item.id, item.marketCard]));
  const tools = cards(activity), priorCards = old.activity === activity ? undefined : cards(old.activity);
  for (const slot of slots) {
    const { id } = slot, prior = previous.get(id);
    if ("toolCallId" in slot) {
      const { toolCallId } = slot, card = tools.get(toolCallId);
      if (!card) continue;
      tools.delete(toolCallId);
      const unchanged = prior?.type === "genui" && prior.toolCallId === toolCallId &&
        (!priorCards || isDeepStrictEqual(priorCards.get(toolCallId), card));
      blocks.push(unchanged ? prior : { id, type: "genui", toolCallId, revision });
    } else {
      let text = slot.text;
      if (visible !== raw) {
        offset += text.length;
        const prefix = raw.slice(0, offset), redacted = redactModelText(prefix, secrets);
        const end = offset === raw.length ? visible.length : visible.startsWith(redacted) ? redacted.length : redactModelText(prefix, secrets, true).length;
        text = visible.slice(written, end);
        written = end;
      }
      if (text) blocks.push(prior?.type === "markdown" && prior.text === text ? prior : { id, type: "markdown", text, revision });
    }
  }
  return blocks.length === old.blocks.length && blocks.every((block, i) => block === old.blocks[i]) ? old.blocks : blocks;
}
