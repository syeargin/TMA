import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ApiService } from '../../core/api.service';
import type { TextPlan } from '../../core/models';
import { TeamStore, textLine } from '../../core/team-store';
import { ToastService } from '../../core/toast.service';
import { Sheet } from '../../shared/sheet';

/**
 * "Text families" about one date (Messaging M4): opens after cancelling a date, or from "Text families"
 * on a date in the next two weeks. Shows the text as it will arrive, who it reaches, and when it goes
 * (texts wait for 6:01 AM in quiet hours), then sends it.
 */
@Component({
  selector: 'th-text-families',
  imports: [Sheet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <th-sheet [heading]="change() === 'cancelled' ? 'Text families: cancelled' : 'Text families: changed'" [open]="open()" (closed)="closed.emit()">
      <div class="tf">
        <p class="small muted" style="margin:0">{{ label() }}</p>
        @if (plan(); as p) {
          @if (p.text) { <div class="tf-bubble" aria-label="The text">{{ p.text }}</div> }
          <label class="tf-note"><span>Add a few words <span class="muted small">(optional)</span></span>
            <input [value]="note()" maxlength="120" placeholder="The gym lost power." (change)="setNote($any($event.target).value)">
          </label>
          @switch (p.reason) {
            @case ('nobody') { <p class="hint warn" role="status">Nobody on the team has text alerts on yet. Families turn them on from their Account page.</p> }
            @case ('cap') { <p class="hint warn" role="status">This would take {{ p.reach }} texts, and the club has {{ p.left }} left this week.</p> }
            @case ('past') { <p class="hint warn" role="status">Texts are for dates in the next two weeks.</p> }
            @case ('club') { <p class="hint warn" role="status">Your club doesn't include text alerts.</p> }
            @default {
              <p class="small" style="margin:0">Goes to <b>{{ p.reach }} {{ p.reach === 1 ? 'person' : 'people' }}</b> with text alerts on.
                @if (p.quiet) { It's quiet hours (9 PM to 6 AM), so it goes at <b>{{ p.sendsAt }}</b>. }</p>
              <p class="small muted" style="margin:0">{{ p.left }} texts left for the club this week.</p>
            }
          }
          @if (error()) { <p class="hint warn" role="alert">{{ error() }}</p> }
          <div class="row">
            <button class="btn primary" type="button" [disabled]="busy() || !!p.reason" (click)="send()">{{ busy() ? 'Sending…' : p.quiet ? 'Text at ' + p.sendsAt : 'Send text' }}</button>
            <button class="btn ghost" type="button" (click)="closed.emit()">Not now</button>
          </div>
        } @else { <p class="small muted">Getting the text ready…</p> }
      </div>
    </th-sheet>
  `,
  styles: [`
    .tf{display:flex;flex-direction:column;gap:12px}
    .tf-bubble{align-self:flex-start;max-width:340px;background:var(--surface-2);border:1px solid var(--line);border-radius:16px 16px 16px 4px;padding:10px 14px;font-size:15px;line-height:1.4;white-space:pre-wrap;overflow-wrap:anywhere}
    .tf-note{display:flex;flex-direction:column;gap:4px}
  `]
})
export class TextFamilies {
  /** The schedule row: an event id, "<eid>-<date>", or a practice's key. */
  readonly itemKey = input('');
  readonly change = input<'cancelled' | 'changed'>('cancelled');
  readonly label = input('');
  readonly open = input(false);
  readonly closed = output<void>();
  private readonly api = inject(ApiService);
  private readonly store = inject(TeamStore);
  private readonly toast = inject(ToastService);
  readonly plan = signal<TextPlan | null>(null);
  readonly note = signal('');
  readonly busy = signal(false);
  readonly error = signal('');

  constructor() {
    effect(() => {
      if (!this.open()) return;
      const key = this.itemKey(), change = this.change();
      untracked(() => { this.note.set(''); this.error.set(''); this.plan.set(null); void this.load(key, change); });
    });
  }

  private async load(key: string, change: 'cancelled' | 'changed') {
    try { this.plan.set(await this.api.previewScheduleText(this.store.teamId(), { key, change, note: this.note() })); }
    catch (e) { this.error.set((e as Error).message); }
  }
  setNote(v: string) { this.note.set(v.trim()); void this.load(this.itemKey(), this.change()); }

  async send() {
    this.busy.set(true); this.error.set('');
    try {
      const r = await this.api.sendScheduleText(this.store.teamId(), { key: this.itemKey(), change: this.change(), note: this.note() });
      this.toast.show(textLine(r.texted, r.held, r.reason));
      this.closed.emit();
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.busy.set(false); }
  }
}
