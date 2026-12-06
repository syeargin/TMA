import { ChangeDetectionStrategy, Component, inject, input, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';

/**
 * A short link from a text (teemhub.net/l/7Kq2xD). Signing in comes first, like any page; then it
 * looks up where the code goes and opens that page.
 */
@Component({
  selector: 'th-short-link',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="page narrow">
      @if (error()) {
        <h2>That link has expired</h2>
        <p>{{ error() }}</p>
        <a class="btn primary" routerLink="/">Open Teem Hub</a>
      } @else { <p class="muted">Opening…</p> }
    </section>
  `
})
export class ShortLink implements OnInit {
  readonly code = input('');
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  readonly error = signal('');

  async ngOnInit() {
    try {
      const { path } = await this.api.resolveLink(this.code());
      await this.router.navigateByUrl(path, { replaceUrl: true });
    } catch (e) { this.error.set((e as Error).message || "Open Teem Hub to see what's new."); }
  }
}
