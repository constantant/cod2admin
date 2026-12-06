import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  MAT_BOTTOM_SHEET_DATA,
  MatBottomSheet,
  MatBottomSheetRef,
} from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import type {
  ActionResponse,
  ModerationKind,
  PlayerDto,
} from '@cod2admin/miniapp-api';
import { ApiService, toApiFailure } from '../../core/api';
import { PresetsService } from '../../core/presets';
import { SessionService } from '../../core/session';
import { formatMinutes } from '../../shared/format';
import { GameName, plainName } from '../../shared/game-name';
import { Icon } from '../../shared/icon';
import { Notify } from '../../shared/notify';
import { t, T } from '../../shared/i18n';

export interface BulkSheetData {
  server: string;
  players: PlayerDto[];
}

type Action = ModerationKind | 'mute' | 'tell';
type Mode = 'menu' | Action | 'result';

interface Failure {
  player: PlayerDto;
  message: string;
}

const LABELS: Record<Action, string> = {
  kick: 'Kick',
  tempban: 'Temp ban',
  ban: 'Ban',
  mute: 'Mute',
  tell: 'Message',
};

/**
 * One action for several selected players (the player list's selection mode). It calls the same
 * per-player endpoints as the player sheet, one player at a time, so each still gets the "is this
 * slot still theirs" check and its own audit entry; whoever fails is listed at the end.
 */
@Component({
  selector: 'c2a-bulk-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    T,
    FormsModule,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    GameName,
    Icon,
  ],
  templateUrl: './bulk-sheet.html',
  styleUrls: ['./player-sheet.scss', './bulk-sheet.scss'],
})
export class BulkSheet {
  private readonly data = inject<BulkSheetData>(MAT_BOTTOM_SHEET_DATA);
  private readonly ref = inject(MatBottomSheetRef<BulkSheet>);
  private readonly api = inject(ApiService);
  private readonly notify = inject(Notify);
  private readonly presetsService = inject(PresetsService);
  protected readonly session = inject(SessionService);

  protected readonly players = this.data.players;
  protected readonly presets = this.presetsService.presets;
  protected readonly durationLabel = (minutes: number) =>
    t(formatMinutes(minutes));
  protected readonly mode = signal<Mode>('menu');
  protected readonly busy = signal(false);
  protected readonly reason = signal('');
  protected readonly message = signal('');
  protected readonly duration = signal(30);
  protected readonly done = signal(0);
  protected readonly failures = signal<Failure[]>([]);
  protected readonly progress = computed(
    () => (100 * this.done()) / this.players.length,
  );
  /** Anything acted on: the list behind the sheet should refresh when it closes. */
  private acted = false;

  constructor() {
    void this.presetsService.load().then(() => {
      const [first] = this.presets().durations;
      if (first) {
        this.duration.set(first);
      }
    });
  }

  protected label(action: Action): string {
    return LABELS[action];
  }

  protected open(mode: Mode): void {
    this.mode.set(mode);
  }

  protected async submit(): Promise<void> {
    const action = this.mode();
    if (this.busy() || action === 'menu' || action === 'result') {
      return;
    }
    if (action === 'tell' && !this.message().trim()) {
      return;
    }
    if (action === 'ban') {
      const ok = await this.notify.confirm({
        title: `Ban ${this.players.length} players?`,
        message:
          'Permanent bans, on every server: by GUID, or by IP for players without one. You can lift them later from Bans.',
        confirm: 'Ban',
        danger: true,
      });
      if (!ok) {
        return;
      }
    }
    await this.runAll(action);
  }

  private async runAll(action: Action): Promise<void> {
    this.busy.set(true);
    // Don't let a stray swipe hide a half-finished run.
    this.ref.disableClose = true;
    this.done.set(0);
    const failures: Failure[] = [];
    // One at a time: each call checks the slot over RCON, and the server answers one command at a time anyway.
    for (const player of this.players) {
      try {
        await this.runOne(action, player);
        this.acted = true;
      } catch (error) {
        failures.push({ player, message: t(toApiFailure(error).message) });
      }
      this.done.update((count) => count + 1);
    }
    this.busy.set(false);
    this.ref.disableClose = false;
    const succeeded = this.players.length - failures.length;
    if (failures.length === 0) {
      this.notify.success(
        `${t(LABELS[action])}: ${succeeded} of ${this.players.length} done.`,
      );
      this.ref.dismiss(true);
      return;
    }
    this.failures.set(failures);
    this.mode.set('result');
  }

  private runOne(action: Action, player: PlayerDto): Promise<ActionResponse> {
    const reason = this.reason().trim() || undefined;
    switch (action) {
      case 'mute':
        return this.api.mute(this.data.server, player.num, {
          name: player.name,
          reason,
          durationMinutes: this.duration() || undefined,
        });
      case 'tell':
        return this.api.tell(this.data.server, {
          num: player.num,
          name: player.name,
          message: this.message().trim(),
        });
      default:
        return this.api.moderate(this.data.server, player.num, action, {
          name: player.name,
          reason,
          durationMinutes: action === 'tempban' ? this.duration() : undefined,
        });
    }
  }

  protected displayName(player: PlayerDto): string {
    return plainName(player.name) || t(`client ${player.num}`);
  }

  protected close(): void {
    this.ref.dismiss(this.acted);
  }
}

/** Opens the sheet; resolves `true` when at least one action went through. */
export function openBulkSheet(sheet: MatBottomSheet, data: BulkSheetData) {
  return sheet.open<BulkSheet, BulkSheetData, boolean>(BulkSheet, {
    data,
    autoFocus: false,
  });
}
