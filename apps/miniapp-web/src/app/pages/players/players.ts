import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import type { PlayerDto } from '@cod2admin/miniapp-api';
import { ApiService } from '../../core/api';
import { LiveService } from '../../core/live';
import { SessionService } from '../../core/session';
import { flagEmoji, formatAgo } from '../../shared/format';
import { GameName, plainName } from '../../shared/game-name';
import { Icon } from '../../shared/icon';
import { Notify } from '../../shared/notify';
import { openBulkSheet } from './bulk-sheet';
import { openPlayerSheet } from './player-sheet';
import { T } from '../../shared/i18n';
import { MapBanner } from '../../shared/map-banner';

type SortKey = 'score' | 'name' | 'ping' | 'num';

/** Live server status and the player list (docs/PLAN-miniapp.md §6.1) — tap a player to act. */
@Component({
  selector: 'c2a-players-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    T,
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    GameName,
    Icon,
    MapBanner,
  ],
  templateUrl: './players.html',
  styleUrl: './players.scss',
})
export class PlayersPage {
  private readonly api = inject(ApiService);
  private readonly sheet = inject(MatBottomSheet);
  private readonly notify = inject(Notify);
  protected readonly live = inject(LiveService);
  protected readonly session = inject(SessionService);

  protected readonly filter = signal('');
  protected readonly sort = signal<SortKey>('score');
  protected readonly refreshing = signal(false);
  /** Selection mode: tapping a row ticks it instead of opening its sheet. */
  protected readonly selecting = signal(false);
  /** Ticked players, by slot and name: a slot that changes hands drops out of the selection. */
  private readonly selectedKeys = signal<ReadonlySet<string>>(new Set());
  /** Re-renders "updated … ago" without a new status. */
  private readonly tick = signal(Date.now());

  protected readonly status = this.live.status;
  protected readonly players = computed(() => {
    const needle = this.filter().trim().toLowerCase();
    const players = (this.status()?.players ?? []).filter(
      (player) =>
        !needle ||
        plainName(player.name).toLowerCase().includes(needle) ||
        player.ip?.includes(needle),
    );
    const key = this.sort();
    return [...players].sort((a, b) => {
      if (key === 'name') {
        return plainName(a.name).localeCompare(plainName(b.name));
      }
      if (key === 'ping') {
        return a.ping - b.ping;
      }
      if (key === 'num') {
        return a.num - b.num;
      }
      return b.score - a.score;
    });
  });
  /** Only players still connected count: someone who left meanwhile can't be acted on. */
  protected readonly selected = computed(() => {
    const keys = this.selectedKeys();
    return (this.status()?.players ?? []).filter((player) =>
      keys.has(selectionKey(player)),
    );
  });
  protected readonly allShownSelected = computed(() => {
    const shown = this.players();
    const keys = this.selectedKeys();
    return (
      shown.length > 0 &&
      shown.every((player) => keys.has(selectionKey(player)))
    );
  });
  /** Bulk actions need at least one of these permissions. */
  protected readonly canAct = computed(
    () =>
      (['kick', 'tempban', 'ban', 'say'] as const).some((permission) =>
        this.session.can(permission),
      ) ||
      (!!this.session.serverInfo()?.chat && this.session.can('mute')),
  );
  protected readonly flagged = computed(
    () => (this.status()?.players ?? []).filter((player) => player.vpn).length,
  );
  protected readonly updated = computed(() => {
    this.tick();
    const status = this.status();
    return status ? formatAgo(status.fetchedAt) : '';
  });

  constructor() {
    const timer = setInterval(() => this.tick.set(Date.now()), 15_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    // A selection belongs to one server.
    effect(() => {
      this.session.server();
      untracked(() => this.stopSelecting());
    });
    // Until the live feed delivers, fetch once so the page isn't empty.
    effect(() => {
      if (this.session.server() && !this.live.status()) {
        untracked(() => void this.refresh(true));
      }
    });
  }

  /** The location already says `LAN` for local addresses, so they get no flag. */
  protected flag(player: PlayerDto): string {
    return flagEmoji(player.countryCode);
  }

  protected async refresh(quiet = false): Promise<void> {
    if (this.refreshing()) {
      return;
    }
    this.refreshing.set(true);
    try {
      this.live.showStatus(await this.api.status(this.session.server()));
    } catch (error) {
      if (!quiet) {
        this.notify.error(error);
      } else {
        this.live.statusError.set((error as Error).message);
      }
    } finally {
      this.refreshing.set(false);
    }
  }

  protected isSelected(player: PlayerDto): boolean {
    return this.selectedKeys().has(selectionKey(player));
  }

  protected startSelecting(): void {
    this.selecting.set(true);
  }

  protected stopSelecting(): void {
    this.selecting.set(false);
    this.selectedKeys.set(new Set());
  }

  protected toggle(player: PlayerDto): void {
    const key = selectionKey(player);
    this.selectedKeys.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  }

  /** Ticks every player the filter shows, or unticks them all if they already are. */
  protected toggleAllShown(): void {
    const shown = this.players().map(selectionKey);
    const all = this.allShownSelected();
    this.selectedKeys.update((keys) => {
      const next = new Set(keys);
      for (const key of shown) {
        if (all) {
          next.delete(key);
        } else {
          next.add(key);
        }
      }
      return next;
    });
  }

  protected rowClick(player: PlayerDto): void {
    if (this.selecting()) {
      this.toggle(player);
    } else {
      this.openPlayer(player);
    }
  }

  protected actOnSelected(): void {
    const players = this.selected();
    if (players.length === 0) {
      return;
    }
    openBulkSheet(this.sheet, { server: this.session.server(), players })
      .afterDismissed()
      .subscribe((done) => {
        if (done) {
          this.stopSelecting();
          void this.refresh(true);
        }
      });
  }

  protected openPlayer(player: PlayerDto): void {
    openPlayerSheet(this.sheet, { server: this.session.server(), player })
      .afterDismissed()
      .subscribe((done) => {
        if (done) {
          void this.refresh(true);
        }
      });
  }
}

function selectionKey(player: PlayerDto): string {
  return `${player.num}:${player.name}`;
}
