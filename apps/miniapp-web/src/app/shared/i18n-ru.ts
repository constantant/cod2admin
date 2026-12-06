/** `2h 30m` → `2ч 30м`: a length, as the gateway and the app write it in English. */
export function ruSpan(span: string): string {
  return span
    .replace(/(\d+)d/g, '$1д')
    .replace(/(\d+)h/g, '$1ч')
    .replace(/(\d+)m/g, '$1м');
}

function ruCount(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const tens = count % 100;
  const units = count % 10;
  if (tens >= 11 && tens <= 14) {
    return many;
  }
  return units === 1 ? one : units >= 2 && units <= 4 ? few : many;
}

/** Permission id → the same Russian as the checklist label. */
const PERMISSION_RU: Readonly<Record<string, string>> = {
  kick: 'Кик',
  tempban: 'Врем. бан',
  mute: 'Заглушить',
  ban: 'Бан',
  say: 'Сказать',
  maps: 'Карты',
  presets: 'Шаблоны',
  vpn: 'VPN',
  'cvars.read': 'Смотреть настройки',
  'cvars.write': 'Менять настройки',
  'servers.view': 'Видеть адреса серверов',
  'servers.assign': 'Назначать серверы',
  'servers.manage': 'Добавлять и убирать серверы',
  'notes.manage': 'Править чужие заметки',
  'admins.manage': 'Управлять составом',
  audit: 'Журнал действий',
  rcon: 'Консоль',
  update: 'Обновить бота',
  'watch.manage': 'Управлять наблюдателем',
  relays: 'Маршруты до Telegram',
  templates: 'Надписи бота в игре',
  logs: 'Найти журнал игры',
  'functions.run': 'Запускать свои функции',
  'functions.manage': 'Создавать свои функции',
  'backup.manage': 'Резервные копии',
};
const permissionRu = (id: string) => PERMISSION_RU[id] ?? id;
const REQUIRED: Readonly<Record<string, string>> = {
  'A map name': 'имя карты',
  'A message': 'сообщение',
  "The player's name": 'имя игрока',
};
const players = (count: string) =>
  `${count} ${ruCount(Number(count), 'игрок', 'игрока', 'игроков')}`;

/** English → Russian, for whole texts. English is the key (i18n.ts). */
export const RU_TEXT: Readonly<Record<string, string>> = {
  // Navigation and common words
  Home: 'Главная',
  Players: 'Игроки',
  Chat: 'Чат',
  Reports: 'Жалобы',
  More: 'Ещё',
  Maps: 'Карты',
  Bans: 'Баны',
  'Notes & watchlist': 'Заметки и наблюдение',
  Servers: 'Серверы',
  'Server settings': 'Настройки сервера',
  'VPN rules': 'Правила VPN',
  Presets: 'Шаблоны',
  Admins: 'Админы',
  'Audit log': 'Журнал действий',
  Console: 'Консоль',
  'Telegram routes': 'Маршруты до Telegram',
  'Game chat lines': 'Надписи бота в игре',
  'What the bot says to players': 'Что бот пишет игрокам',
  'Bot update': 'Обновление бота',
  'Switch map, restart, edit the rotation': 'Смена карты, перезапуск, ротация',
  'Browse, edit, lift, add': 'Просмотр, изменение, снятие, добавление',
  'Keep an eye on a player': 'Присмотреть за игроком',
  'Watch evidence': 'Записи наблюдателя',
  'Scores the watcher stored': 'Оценки, которые он сохранил',
  'Game bot': 'Игровой бот',
  'Turn it on, change its settings, read the scores':
    'Включить, настроить, смотреть оценки',
  'Every server the bot manages': 'Все серверы бота',
  'What the server reports': 'Что сообщает сервер',
  'Kick VPN players, exceptions, networks': 'Кик за VPN, исключения, сети',
  'One-tap reasons, lengths and messages':
    'Причины, сроки и сообщения в одно нажатие',
  'Who has access, and what they can do': 'У кого есть доступ и что они могут',
  'Who did what': 'Кто что делал',
  'Raw RCON commands': 'Команды RCON напрямую',
  'How the bot reaches Telegram': 'Как бот подключается к Telegram',
  'Install a new version': 'Поставить новую версию',
  owner: 'владелец',
  admin: 'админ',
  moderator: 'модератор',
  OK: 'ОК',
  Cancel: 'Отмена',
  Save: 'Сохранить',
  'Saved.': 'Сохранено.',
  Add: 'Добавить',
  Edit: 'Изменить',
  Delete: 'Удалить',
  Remove: 'Убрать',
  Back: 'Назад',
  Clear: 'Сбросить',
  Reload: 'Обновить',
  Refresh: 'Обновить',
  Load: 'Загрузить',
  'Load more': 'Загрузить ещё',
  'Show more': 'Показать ещё',
  'Loading…': 'Загрузка…',
  'Try again': 'Повторить',
  Go: 'Выполнить',
  Set: 'Задать',
  'Set…': 'Задать…',
  All: 'Все',
  'just now': 'только что',
  unknown: 'неизвестно',
  from: 'от',
  by: 'выдал',
  to: 'кому:',
  ms: 'мс',
  '(you)': '(вы)',
  '(empty)': '(пусто)',

  // App shell
  'No access': 'Нет доступа',
  "Can't open the manager": 'Не удалось открыть приложение',
  'Opened outside Telegram. For local development, start the bot with MINIAPP_DEV_TELEGRAM_ID.':
    'Открыто не из Telegram. Для локальной разработки запустите бота с MINIAPP_DEV_TELEGRAM_ID.',
  Live: 'На связи',
  'Reconnecting…': 'Переподключение…',
  Server: 'Сервер',

  // Dashboard
  Online: 'В сети',
  Offline: 'Не в сети',
  offline: 'не в сети',
  'players now': 'игроков сейчас',
  map: 'карта',
  Period: 'Период',
  '24 hours': '24 часа',
  '7 days': '7 дней',
  '30 days': '30 дней',
  'All time': 'За всё время',
  'No history for this period yet. The bot checks the server once a minute and keeps 30 days.':
    'За этот период истории пока нет. Бот проверяет сервер раз в минуту и хранит данные 30 дней.',
  peak: 'пик',
  average: 'в среднем',
  uptime: 'в сети',
  Chart: 'График',
  Table: 'Таблица',
  Time: 'Время',
  'Most played': 'Чаще всего играют',
  'By time with at least one player on.':
    'По времени, когда на сервере был хотя бы один игрок.',
  'All server settings': 'Все настройки сервера',

  // Players
  players: 'игроков',
  'players ·': 'игроков ·',
  'on VPN': 'с VPN',
  Updated: 'Обновлено',
  'Name or IP': 'Имя или IP',
  'Sort by': 'Сортировка',
  Score: 'Счёт',
  Ping: 'Пинг',
  Name: 'Имя',
  Axis: 'Ось',
  Allies: 'Союзники',
  'Nobody is playing right now.': 'Сейчас никто не играет.',
  'No status yet.': 'Состояния пока нет.',
  'On the watchlist': 'В списке наблюдения',
  'Has notes': 'Есть заметки',
  ending: 'финиш',
  'Known player': 'Известный игрок',
  'Known name, other GUID': 'Известный ник, другой GUID',
  'Known name, other network': 'Известный ник, другая сеть',
  '· on': '· на',
  '· bot v': '· бот v',
  '· score': '· счёт',
  '· ping': '· пинг',
  '· on the watchlist': '· в списке наблюдения',
  '· has notes': '· есть заметки',
  Location: 'Откуда',
  Provider: 'Провайдер',
  Flag: 'Метка',
  '0 (none — bans use the IP)': '0 (нет, баны идут по IP)',
  Kick: 'Кик',
  'Temp ban': 'Врем. бан',
  Ban: 'Бан',
  'Ban…': 'Забанить…',
  Message: 'Сообщение',
  'History & notes': 'История и заметки',
  'Private message': 'Личное сообщение',
  Send: 'Отправить',
  Duration: 'Срок',
  'Reason (optional)': 'Причина (необязательно)',
  'Common reasons': 'Частые причины',
  Notes: 'Заметки',
  'None.': 'Нет.',
  'Add a note on': 'Заметка на',
  'their name': 'его имя',
  Watch: 'Следить',
  'Actions on this server': 'Действия на этом сервере',
  'None on record.': 'Записей нет.',
  'None on record, by this name.': 'Записей с этим именем нет.',
  Lifted: 'Снят',
  Temp: 'Временный',
  Permanent: 'Навсегда',
  permanent: 'навсегда',
  'no reason': 'без причины',
  'A permanent ban, on every server. You can lift it later from Bans.':
    'Бан навсегда, на всех серверах. Снять его можно позже в разделе «Баны».',
  'A permanent ban of their IP (they have no GUID), on every server. You can lift it later from Bans.':
    'Бан по IP навсегда (GUID у игрока нет), на всех серверах. Снять его можно позже в разделе «Баны».',

  // Chat
  'No chat feed for': 'Нет чата для сервера',
  "The bot reads chat from the server's games_mp.log, so it has to run on the game server's machine with COD2_LOG_PATH set. A bot that manages the server over RCON only can't see the chat.":
    'Бот читает чат из games_mp.log сервера, поэтому должен работать на той же машине, с настроенным путём к журналу. Бот, который управляет сервером только по RCON, чата не видит.',
  team: 'команда',
  'Nothing said yet.': 'Пока никто ничего не написал.',
  'Send to': 'Кому',
  Everyone: 'Всем',
  'Message to everyone': 'Сообщение всем',
  'You can read the chat. Writing to it needs the say permission.':
    'Чат можно читать. Чтобы писать в него, нужно право «Сказать».',
  'That player has left — pick someone else.':
    'Этот игрок вышел. Выберите другого.',

  // Reports
  'Which reports': 'Какие жалобы',
  Open: 'Открытые',
  Closed: 'Закрытые',
  'No reason given': 'Причина не указана',
  'Nobody with that name is on now.':
    'Сейчас на сервере нет игрока с таким именем.',
  Ignore: 'Игнорировать',
  'Mark handled': 'Отметить решённой',
  'No closed reports yet.': 'Закрытых жалоб пока нет.',
  'No open reports. Players file them in game with !report.':
    'Открытых жалоб нет. Игроки подают их в игре командой !report.',
  'Close this report?': 'Закрыть жалобу?',
  Handled: 'Решена',
  Ignored: 'Проигнорирована',
  handled: 'решена',
  ignored: 'проигнорирована',
  Kicked: 'Кикнут',
  Banned: 'Забанен',
  'Temp-banned': 'Временно забанен',
  'IP-banned (GUID unavailable)': 'Забанен по IP (нет GUID)',
  'IP temp-banned (GUID unavailable)': 'Временно забанен по IP (нет GUID)',
  'Ignored.': 'Проигнорировано.',
  'Marked as handled.': 'Отмечено как решённая.',

  // Game bot and watch evidence
  'Game bot is on': 'Игровой бот включён',
  'Connects a spectator on this server. The mode says whether it stays quiet, flags, reports, or kicks.':
    'Подключает зрителя на этот сервер. Режим решает, молчать ему, ставить метку, жаловаться или кикать.',
  Off: 'Выкл',
  Report: 'Жалоба',
  Join: 'Вход',
  Spectator: 'Зритель',
  'Private slot': 'Приватный слот',
  'Confirmed aim features': 'Подтверждённые признаки прицеливания',
  'Flag score': 'Порог метки',
  'Kick score': 'Порог кика',
  'Samples needed': 'Нужно сэмплов',
  'Lives of this player': 'Жизни этого игрока',
  'Extreme lives': 'Крайние жизни',
  'Session lives': 'Жизни за сессию',
  'Cooldown (ms)': 'Пауза (мс)',
  'Kicks per hour': 'Киков в час',
  'Cards per hour': 'Карточек в час',
  'Private slots before': 'Приватных слотов было',
  Protocol: 'Протокол',
  'Blank leaves an optional number unset.':
    'Пустое поле оставляет необязательное число незаданным.',
  'Kick needs two confirmed aim features.':
    'Для кика нужны два подтверждённых признака прицеливания.',
  'The bot generated the private password. /watch password in a private chat shows it.':
    'Пароль придумал бот. /watch password в личном чате его показывает.',
  'The server already had a private password. The bot kept it.':
    'На сервере уже был приватный пароль. Бот его не менял.',
  'No private password yet. The bot creates one when it reserves a slot.':
    'Приватного пароля ещё нет. Бот создаст его, когда займёт слот.',
  'Fix the game bot settings before turning it on.':
    'Сначала исправьте настройки игрового бота.',
  'The private password is not stored in watch settings.':
    'Приватный пароль не хранится в настройках наблюдателя.',
  'Kick mode needs confirmedAimFeatures 2.':
    'Режим кика требует confirmedAimFeatures 2.',
  'Say what to change on the game bot.':
    'Напишите, что изменить у игрового бота.',
  'confirmedAimFeatures must be 0, 1, or 2.':
    'confirmedAimFeatures должно быть 0, 1 или 2.',
  'Bot name': 'Имя бота',
  'Players see this name. A new name reconnects the bot.':
    'Это имя видят игроки. Новое имя переподключает бота.',
  'Turn the game bot on?': 'Включить игрового бота?',
  'A spectator with this name joins the selected server.':
    'Зритель с этим именем зайдёт на выбранный сервер.',
  'The game bot name must be 1-32 characters.':
    'Имя игрового бота — от 1 до 32 символов.',
  'The game bot needs a name.': 'Игровому боту нужно имя.',
  'Say whether the game bot is on, or give it a name.':
    'Скажите, включён ли игровой бот, или дайте ему имя.',
  'Scores and reasons the watcher stored for this server. The angle window is empty until a later change sends one.':
    'Оценки и причины, которые наблюдатель сохранил для этого сервера. Окно углов пустое, пока более поздняя версия не начнёт его присылать.',
  'Life score': 'Оценка жизни',
  Profile: 'Профиль',
  'No angle trace stored.': 'Окно углов не сохранено.',
  'No watch evidence on this server yet.':
    'На этом сервере пока нет записей наблюдателя.',

  // Notes
  'Name, IP, GUID or text': 'Имя, IP, GUID или текст',
  'Watchlist only': 'Только список наблюдения',
  'Stop watching': 'Перестать следить',
  'No notes match.': 'Заметок не найдено.',
  'No notes yet. Add one here, or from a player.':
    'Заметок пока нет. Добавьте здесь или в карточке игрока.',
  'Add a note': 'Новая заметка',
  About: 'О ком',
  'A name': 'Имя',
  'An IP': 'IP',
  'A GUID': 'GUID',
  'Names can be taken by anyone; an IP or GUID is more certain.':
    'Имя может взять кто угодно; IP или GUID надёжнее.',
  'Name, IP or GUID': 'Имя, IP или GUID',
  Note: 'Заметка',
  'Put on the watchlist': 'В список наблюдения',
  'Note added.': 'Заметка добавлена.',
  'Edit note': 'Изменить заметку',
  'Delete this note?': 'Удалить заметку?',
  'Note deleted.': 'Заметка удалена.',

  // Maps
  'Now playing': 'Сейчас идёт',
  'Next map': 'Следующая карта',
  'Restart map': 'Перезапустить карту',
  'Restart round': 'Перезапустить раунд',
  Mode: 'Режим',
  'Game mode': 'Режим игры',
  'Find a map': 'Найти карту',
  'Map view': 'Вид списка карт',
  Previews: 'Превью',
  Compact: 'Компактно',
  '— load in': '— запустить в режиме',
  "custom map — you'll be asked to confirm.":
    'нестандартная карта: приложение попросит подтвердить.',
  'From the rotation': 'Из ротации',
  '— map and mode as configured': '— карта и режим как в настройках',
  'The server lists no maps.': 'Сервер не показывает список карт.',
  'Restart the map?': 'Перезапустить карту?',
  'Reloads the current map. Scores start over.':
    'Текущая карта загрузится заново. Счёт обнулится.',
  'Restart the round?': 'Перезапустить раунд?',
  'A quick restart, without reloading the level. Scores start over.':
    'Быстрый перезапуск без загрузки уровня. Счёт обнулится.',
  'Go to the next map?': 'Перейти к следующей карте?',
  'Ends this map and moves on in the rotation.':
    'Текущая карта закончится, начнётся следующая из ротации.',
  Restart: 'Перезапустить',
  Switch: 'Сменить',
  'The current round ends and everyone loads the new map.':
    'Текущий раунд закончится, и все загрузят новую карту.',
  "It's not a standard CoD2 map: players who don't have it may be dropped unless the server offers downloads.":
    'Это нестандартная карта CoD2: игроков без неё может выкинуть, если сервер не раздаёт файлы.',
  'Map rotation': 'Ротация карт',
  "Lasts until the server restarts: to keep it, put it in the server's config too.":
    'Действует до перезапуска сервера. Чтобы сохранить, пропишите её и в конфиге сервера.',
  'Move up': 'Выше',
  'Move down': 'Ниже',
  Map: 'Карта',
  "Rotation saved. It lasts until the server restarts: to keep it, put it in the server's config too.":
    'Ротация сохранена. Она действует до перезапуска сервера: чтобы сохранить, пропишите её и в конфиге сервера.',

  // Bans
  'Ban type': 'Тип бана',
  'IP bans': 'Баны по IP',
  'GUID bans': 'Баны по GUID',
  'Show lifted': 'Показывать снятые',
  'Name, IP or reason': 'Имя, IP или причина',
  Mute: 'Заглушить',
  Unmute: 'Снять',
  'Muted players': 'Заглушённые игроки',
  'A warning, then kicks for chatting':
    'За сообщения в чате: предупреждение, затем кик',
  'Until lifted': 'Пока не снимут',
  'No muted players.': 'Заглушённых игроков нет.',
  "The game can't block chat, so their messages still appear. The first gets them a private warning, each one after that a kick. Applies on every server whose chat the bot can read.":
    'Игра не умеет блокировать чат, поэтому сообщения игрока всё равно появятся. За первое он получит личное предупреждение, за каждое следующее — кик. Действует на всех серверах, чат которых бот может читать.',
  'Name or GUID': 'Имя или GUID',
  'Most players have no GUID (GUID 0), so most bans are IP bans.':
    'У большинства игроков нет GUID (GUID 0), поэтому почти все баны идут по IP.',
  selected: 'выбрано',
  // Bulk actions on the player list
  'Select all': 'Выбрать всех',
  'Act…': 'Действие…',
  Done: 'Готово',
  "These didn't go through:": 'Не получилось:',
  'Each player gets it privately.': 'Каждый игрок получит его лично.',
  'Permanent bans, on every server: by GUID, or by IP for players without one. You can lift them later from Bans.':
    'Постоянные баны на всех серверах: по GUID, а у кого его нет — по IP. Снять их можно потом в разделе «Баны».',
  Unban: 'Разбанить',
  Actions: 'Действия',
  'Edit reason or expiry': 'Изменить причину или срок',
  'No bans.': 'Банов нет.',
  'Add a ban': 'Добавить бан',
  'Edit ban': 'Изменить бан',
  Reason: 'Причина',
  Expiry: 'Срок',
  Keep: 'Не менять',
  'from now': 'с этого момента',
  'By IP': 'По IP',
  'By GUID': 'По GUID',
  'IP address': 'IP-адрес',
  'Player name': 'Имя игрока',
  Length: 'Срок',
  'Applies on every server. Someone online now is kicked within seconds.':
    'Действует на всех серверах. Если игрок сейчас на сервере, его кикнет через несколько секунд.',
  'Ban updated.': 'Бан изменён.',
  'Unbanned.': 'Разбанен.',
  'Lifts every ban on these GUIDs/IPs, on all servers.':
    'Снимет все баны этих GUID и IP на всех серверах.',

  // Console, settings
  'Run again': 'Повторить',
  Run: 'Выполнить',
  '(no output)': '(нет вывода)',
  'RCON command on': 'Команда RCON на',
  'Sent as typed, like /rcon in the chat. Every command goes into the audit log.':
    'Отправляется как написано, как /rcon в чате. Каждая команда попадает в журнал действий.',
  'Find a setting': 'Найти настройку',
  What: 'Что сообщает',
  "reports publicly. A change can be undone by a server restart, unless it's in the server's config too.":
    'для всех. После перезапуска сервера изменение может пропасть, если его нет и в конфиге сервера.',
  'Nothing to show.': 'Показывать нечего.',
  'Set a server setting': 'Задать настройку сервера',
  Setting: 'Настройка',
  Value: 'Значение',

  // Admins
  'Add someone': 'Добавить человека',
  Moderator: 'Модератор',
  Admin: 'Админ',
  none: 'нет',
  Say: 'Сказать',
  VPN: 'VPN',
  'View settings': 'Смотреть настройки',
  'Change settings': 'Менять настройки',
  'View server addresses': 'Видеть адреса серверов',
  'Assign servers': 'Назначать серверы',
  'Add and remove servers': 'Добавлять и убирать серверы',
  "Edit others' notes": 'Править чужие заметки',
  'Manage staff': 'Управлять составом',
  'Update the bot': 'Обновить бота',
  'Manage the watcher': 'Управлять наблюдателем',
  'Find the game log': 'Найти журнал игры',
  'Only the owner can grant the console, bot update, and watcher.':
    'Консоль, обновление бота и наблюдателя может выдать только владелец.',
  '· added by': '· добавил',
  "Hasn't opened the bot yet": 'Ещё не открывал бота',
  'They can find their Telegram ID by opening this app: it shows it when they have no access.':
    'Свой ID в Telegram человек увидит, открыв это приложение: оно покажет его, если доступа нет.',
  'Telegram ID': 'ID в Telegram',
  "They'll lose access to the bot and this app right away.":
    'Человек сразу потеряет доступ к боту и приложению.',
  'Removed from admins.': 'Убран из админов.',

  // Audit
  'Target or reason': 'Цель или причина',
  Action: 'Действие',
  From: 'Откуда',
  Anywhere: 'Отовсюду',
  'Chat command': 'Команда в чате',
  'Chat button': 'Кнопка в чате',
  App: 'Приложение',
  Automatic: 'Автоматически',
  'AI connection': 'Подключение ИИ',
  'Nothing matches.': 'Ничего не найдено.',
  'The bot': 'Бот',

  // Servers
  'Add a server': 'Добавить сервер',
  default: 'основной',
  'open now': 'открыт',
  'Open this one': 'Открыть',
  Select: 'Выбрать',
  'unknown map': 'неизвестная карта',
  'Not answering right now.': 'Сейчас не отвечает.',
  Address: 'Адрес',
  Log: 'Журнал',
  'not read': 'не читается',
  '!report cards': 'Карточки !report',
  'Go to the bound chat': 'Приходят в привязанный чат',
  'Make default': 'Сделать основным',
  'Game log…': 'Журнал игры…',
  'Update…': 'Изменить…',
  'The bot tries the address and password before saving anything (up to ~10 seconds).':
    'Перед сохранением бот проверит адрес и пароль (до ~10 секунд).',
  'Check and save': 'Проверить и сохранить',
  'Check and add': 'Проверить и добавить',
  'Short name': 'Короткое имя',
  'Letters, digits, - and _': 'Латинские буквы, цифры, - и _',
  Port: 'Порт',
  'RCON password': 'Пароль RCON',
  'The bot stops managing it right away. Bans stay; add the server again to pick up where you left off.':
    'Бот сразу перестанет им управлять. Баны останутся; добавьте сервер снова, чтобы продолжить.',
  'Chat and !report need the bot to read the games_mp.log of this server. The search looks through this machine and can take up to ~30 seconds.':
    'Для чата и !report бот должен читать games_mp.log этого сервера. Поиск идёт по этой машине и может занять до ~30 секунд.',
  'What to do': 'Что сделать',
  'Find it for me': 'Найти автоматически',
  'Use the path below': 'Использовать путь ниже',
  'Stop reading the log': 'Перестать читать журнал',
  Path: 'Путь',
  'Which one is it?': 'Какой из них?',
  "These could be the log, but the bot can't tell for sure.":
    'Похоже, журнал один из этих файлов, но бот не может сказать точно.',
  'Use it': 'Использовать',
  File: 'Файл',
  'Log not changed': 'Журнал не изменён',

  // VPN
  'Kick players on a VPN': 'Кикать игроков с VPN',
  'Players marked 🛡 (VPN, proxy, Tor, hosting or a network below) are kicked on sight on every server. Nobody is banned: a VPN address is shared by strangers.':
    'Игроков с меткой 🛡 (VPN, прокси, Tor, хостинг или сеть из списка ниже) кикает сразу на всех серверах. Банов нет: адрес VPN делят между собой незнакомые люди.',
  'Lines the bot sends into the game. Leave one empty to send nothing. A message someone types is not one of these.':
    'Строки, которые бот сам пишет в игру. Пустая строка ничего не отправляет. Текст, который кто-то набрал сам, сюда не входит.',
  'Only that player': 'Только этому игроку',
  Placeholders: 'Подстановки',
  'Players see now': 'Сейчас игроки видят',
  'Sends nothing.': 'Ничего не отправляется.',
  'VPN kick': 'Кик за VPN',
  'Watch kick': 'Кик наблюдателя',
  'Mute warning': 'Предупреждение о заглушении',
  'Never kicked': 'Никогда не кикать',
  'GUID or name': 'GUID или имя',
  'Anyone can take a name; a GUID is safer.':
    'Имя может взять кто угодно; GUID надёжнее.',
  'Nobody is exempt.': 'Исключений нет.',
  'Networks marked as VPN': 'Сети с меткой VPN',
  'Player IP or ASN': 'IP игрока или ASN',
  'For VPNs the public lists miss: everyone on that provider gets the mark.':
    'Для VPN, которых нет в публичных списках: метку получат все игроки этого провайдера.',
  'None yet.': 'Пока нет.',
  'VPN flags are off on this bot (VPN_FLAG_ENABLED=false), so nobody gets flagged and nobody is kicked.':
    'Метки VPN в этом боте выключены (VPN_FLAG_ENABLED=false), поэтому никого не отмечает и не кикает.',
  'Start kicking VPN players?': 'Начать кикать игроков с VPN?',
  'Everyone marked 🛡 is kicked on sight, on every server, starting within seconds.':
    'Всех с меткой 🛡 начнёт кикать на всех серверах уже через несколько секунд.',
  'Turn on': 'Включить',

  // Known players
  'Mark as known': 'Отметить как известного',
  "The bot can't tell this player's network or GUID (a local address, and no GUID). Enter an ASN or a GUID to save them as a known player.":
    'Бот не может определить сеть или GUID этого игрока (локальный адрес и GUID нет). Введите ASN или GUID, чтобы сохранить его как известного игрока.',
  'Known player added.': 'Известный игрок добавлен.',
  'Add this network to known': 'Добавить эту сеть в известные',
  'Add this GUID to known': 'Добавить этот GUID в известные',
  'Add network or GUID to known': 'Добавить сеть или GUID в известные',
  '⚠️ known name, other GUID': '⚠️ известный ник, другой GUID',
  'Network or GUID': 'Сеть или GUID',
  'Player IP, ASN or GUID': 'IP игрока, ASN или GUID',
  'Add a network or GUID': 'Добавить сеть или GUID',
  'Enter a player IP, an ASN like AS12389, or a GUID like guid:716922.':
    'Введите IP игрока, ASN вроде AS12389 или GUID вроде guid:716922.',
  'No such GUID on this player.': 'У этого игрока нет такого GUID.',
  'That is the last network or GUID — remove the player instead.':
    'Это последняя сеть или GUID — удалите игрока целиком.',
  "Couldn't find this player's provider network or GUID. Add the network by ASN under Known players.":
    'Не удалось определить сеть провайдера или GUID игрока. Добавьте сеть по ASN в разделе «Известные игроки».',
  '· known player': '· известный игрок',
  '· known name, other network': '· известный ник, другая сеть',
  "Couldn't find this player's provider network. Add it by ASN under Known players.":
    'Не удалось определить сеть провайдера этого игрока. Добавьте её по ASN в разделе «Известные игроки».',
  'Known players': 'Известные игроки',
  'Nicknames tied to their networks': 'Ники, привязанные к их сетям',
  'Known-name kick': 'Кик под известным ником',
  'Use the known players list': 'Применять список известных игроков',
  'A listed name from a listed network is never kicked for a VPN. The same name from any other network, or with a different GUID, is kicked on sight on every server. Nobody is banned, and bans and mutes still apply.':
    'Ник из списка с «своей» сети никогда не кикают за VPN. Тот же ник с любой другой сети или с другим GUID кикает сразу на всех серверах. Банов нет, а баны и муты действуют как обычно.',
  'Add a known player': 'Добавить известного игрока',
  Nickname: 'Ник',
  'Adding a name that is already listed gives it one more network or GUID. The ASN only tells the provider: someone on the same provider with the same name passes. A real GUID (most players have 0) is stronger: a different GUID on a listed name is kicked, even from a listed network.':
    'Если ник уже в списке, ему добавится ещё одна сеть или GUID. ASN говорит лишь о провайдере: человек у того же провайдера с тем же ником пройдёт. Настоящий GUID (у большинства игроков он 0) надёжнее: другой GUID у ника из списка кикают даже с «своей» сети.',
  Network: 'Сеть',
  'Start enforcing the known players list?':
    'Начать применять список известных игроков?',
  'A listed name from a network that is not listed for it is kicked on sight, on every server, starting within seconds. Check the list first.':
    'Ник из списка с сети, которой у него нет, кикнут сразу на всех серверах, уже через несколько секунд. Сначала проверьте список.',
  'Add a network': 'Добавить сеть',
  'Remove this known player?': 'Убрать этого известного игрока?',

  // Presets
  'One per line. Everyone with access sees the same ones.':
    'По одному на строку. Шаблоны общие для всех, у кого есть доступ.',
  'Reasons for kicks and bans': 'Причины киков и банов',
  'Temp-ban lengths, in minutes': 'Сроки временных банов, в минутах',
  '30 = 30 minutes, 1440 = a day, 10080 = a week':
    '30 — полчаса, 1440 — сутки, 10080 — неделя',
  'Ready-made chat messages': 'Готовые сообщения в чат',

  // Telegram routes
  'Connected through': 'Подключён через',
  'Try api.telegram.org directly first':
    'Сначала пробовать api.telegram.org напрямую',
  'Routes, in the order tried': 'Маршруты в порядке проверки',
  'Check all': 'Проверить все',
  'Checking…': 'Проверка…',
  'in use': 'используется',
  'Add a relay': 'Добавить релей',
  Downloading: 'Скачиваю',
  'The connection dropped; trying again.':
    'Соединение оборвалось, пробую снова.',
  Backups: 'Резервные копии',
  'Save the bot’s data, restore it, send it to Telegram':
    'Сохранить данные бота, восстановить их, отправить в Telegram',
  'Make a backup': 'Сделать резервную копию',
  'The file is encrypted with a passphrase you choose. Keep the passphrase: without it the file cannot be opened.':
    'Файл шифруется выбранной вами парольной фразой. Сохраните фразу: без неё файл не открыть.',
  Passphrase: 'Парольная фраза',
  'At least 12 characters.': 'Не меньше 12 символов.',
  'Backups on the bot': 'Копии на боте',
  'No backups yet.': 'Копий пока нет.',
  Download: 'Скачать',
  'Send to my chat': 'Отправить мне в чат',
  Restore: 'Восстановить',
  'Restore from a file': 'Восстановить из файла',
  'Choose a backup from this device, or use Restore on a file above.':
    'Выберите копию на этом устройстве или нажмите «Восстановить» у файла выше.',
  'Choose a file': 'Выбрать файл',
  'Passphrase of this backup': 'Парольная фраза этой копии',
  'Check the file': 'Проверить файл',
  Made: 'Сделана',
  'bot version': 'версия бота',
  'In file': 'В файле',
  Now: 'Сейчас',
  'This replaces the data above with the file. The current data is saved to a file on the bot first, and the bot restarts.':
    'Данные выше будут заменены данными из файла. Текущие данные сначала сохраняются в файл на боте, затем бот перезапускается.',
  'Type REPLACE to confirm': 'Введите REPLACE для подтверждения',
  Schedule: 'Расписание',
  'The bot makes a backup on a schedule, keeps a few on its disk, and sends the encrypted file to the owner’s chat with the bot.':
    'Бот делает копию по расписанию, хранит несколько на диске и отправляет зашифрованный файл владельцу в чат с ботом.',
  'Passphrase for scheduled backups': 'Парольная фраза для копий по расписанию',
  saved: 'сохранена',
  'not set': 'не задана',
  'It comes from the bot’s config file (BACKUP_PASSPHRASE).':
    'Она берётся из файла настроек бота (BACKUP_PASSPHRASE).',
  'New passphrase': 'Новая парольная фраза',
  'Save passphrase': 'Сохранить фразу',
  'Forget it': 'Забыть',
  'It is stored on the bot, encrypted. If you forget it, those backups cannot be opened.':
    'Она хранится на боте в зашифрованном виде. Если вы её забудете, такие копии не открыть.',
  'Back up on a schedule': 'Копировать по расписанию',
  'How often': 'Как часто',
  'Every day at a time': 'Каждый день в заданное время',
  'Every few hours': 'Каждые несколько часов',
  'Time (bot’s local time)': 'Время (местное время бота)',
  'Every how many hours': 'Раз во сколько часов',
  'Send to Telegram': 'Отправлять в Telegram',
  'The file': 'Файл',
  'Only a message': 'Только сообщение',
  Nothing: 'Ничего',
  'Keep on the bot': 'Хранить на боте',
  'No owner has claimed the bot, so nothing can be sent to Telegram.':
    'У бота нет владельца, поэтому в Telegram ничего не отправить.',
  'A file over 50 MB is sent without the history and watch data, or in parts. The full file stays on the bot.':
    'Файл больше 50 МБ отправляется без истории и данных наблюдателя или по частям. Полный файл остаётся на боте.',
  'Back up now': 'Сделать копию сейчас',
  'Last run': 'Последний запуск',
  'Admins, servers and settings': 'Админы, серверы и настройки',
  'Bans and mutes': 'Баны и заглушения',
  'Audit log, reports, notes and players': 'Журнал, жалобы, заметки и игроки',
  'Watcher data (large)': 'Данные наблюдателя (много)',
  'Backup saved.': 'Копия сохранена.',
  'Delete this backup?': 'Удалить эту копию?',
  'Replace the data with this backup?': 'Заменить данные этой копией?',
  'Everything the bot has now is replaced. It is saved to a file first.':
    'Всё, что сейчас есть у бота, будет заменено. Сначала оно сохраняется в файл.',
  'Forget the saved passphrase?': 'Забыть сохранённую фразу?',
  'The schedule turns off until you save one again.':
    'Расписание выключится, пока вы снова не сохраните фразу.',
  Forget: 'Забыть',
  "It's checked before it's saved.": 'Перед сохранением релей проверяется.',
  'Back to the defaults': 'Вернуть настройки по умолчанию',
  'Remove this relay?': 'Убрать этот релей?',
  'Go back to the defaults?': 'Вернуть настройки по умолчанию?',
  'Relays you added are dropped.': 'Добавленные вами релеи будут удалены.',
  Reset: 'Сбросить',

  // Self-update
  Running: 'Работает',
  Available: 'Доступна',
  'This is the latest version.': 'Это последняя версия.',
  "Couldn't ask GitHub for the latest version:":
    'Не удалось узнать последнюю версию на GitHub:',
  'Updating. The bot restarts and this app reconnects by itself; the result comes to your chat with the bot.':
    'Идёт обновление. Бот перезапустится, приложение подключится само; результат придёт в ваш чат с ботом.',
  "This install can't update itself: re-run install.sh to enable it.":
    'Эта установка не обновляется сама: чтобы включить, запустите install.sh ещё раз.',
  'Update to': 'Обновить до',
  'Check again': 'Проверить снова',
  "What's new": 'Что нового',
  'Recent releases': 'Последние версии',
  installed: 'установлена',
  'No notes for this release.': 'Для этой версии нет описания.',
  Features: 'Новое',
  Fixes: 'Исправления',
  'Breaking Changes': 'Несовместимые изменения',
  Performance: 'Скорость',
  'This restarts the bot. It rolls back by itself if the new version fails to start.':
    'Бот перезапустится. Если новая версия не запустится, он сам вернётся на старую.',
  Update: 'Обновить',

  // From the gateway
  'Open this app from the bot in Telegram.':
    'Откройте приложение из бота в Telegram.',
  'This session is too old — close the app and open it again from the bot.':
    'Сессия устарела. Закройте приложение и откройте его снова из бота.',
  "Can't reach the bot. Check your connection and try again.":
    'Нет связи с ботом. Проверьте подключение и повторите.',
  'Something went wrong on the bot. Check its log.':
    'В боте что-то пошло не так. Проверьте его журнал.',
  'Too many actions at once — wait a few seconds.':
    'Слишком много действий сразу. Подождите несколько секунд.',
  "The game server didn't respond, even after retrying for ~10 seconds — it may be rate-limiting queries or offline. Try again in a moment.":
    'Игровой сервер не ответил даже после ~10 секунд попыток: возможно, он ограничивает запросы или выключен. Повторите чуть позже.',
  'Sent.': 'Отправлено.',
  'Already up to date.': 'Версия уже последняя.',
  'A rotation entry is invalid.': 'В ротации есть неверная запись.',
  'Choose an IP or GUID ban.': 'Выберите бан по IP или GUID.',
  'Enter a GUID or a name.': 'Введите GUID или имя.',
  'No such ban.': 'Такого бана нет.',
  'No such note.': 'Такой заметки нет.',
  'On or off?': 'Включить или выключить?',
  'Pick a game mode.': 'Выберите режим игры.',
  'Unknown action.': 'Неизвестное действие.',
  'Unknown command.': 'Неизвестная команда.',
  'Unknown report or action.': 'Неизвестная жалоба или действие.',
  'Write something in the note.': 'Напишите что-нибудь в заметке.',
  "Changing the RCON password from here would cut the bot off from this server. Change it in the server's config, then update the server here.":
    'Если сменить пароль RCON отсюда, бот потеряет связь с сервером. Смените его в конфиге сервера, затем обновите сервер здесь.',
  'Enter a full path, starting with /.': 'Введите полный путь, начиная с /.',
  'Enter a GUID (not 0), an IPv4 address or a player name.':
    'Введите GUID (не 0), адрес IPv4 или имя игрока.',
  'Enter an https address, like https://my-relay.deno.dev':
    'Введите адрес https, например https://my-relay.deno.dev',
  'Enter an IPv4 address, like 203.0.113.7.':
    'Введите адрес IPv4, например 203.0.113.7.',
  'Enter a player IP or an ASN, like AS12389.':
    'Введите IP игрока или ASN, например AS12389.',
  'Enter a nickname.': 'Введите ник.',
  'No such known player.': 'Такого известного игрока нет.',
  'No such network on this player.': 'У этого игрока нет такой сети.',
  'That is the last network — remove the player instead.':
    'Это последняя сеть — удалите игрока целиком.',
  'Enter a player IP or an ASN, like AS202226.':
    'Введите IP игрока или ASN, например AS202226.',
  'Enter the GUID the server shows (not 0).':
    'Введите GUID, который показывает сервер (не 0).',
  'Enter their numeric Telegram ID. They can see it by opening this app.':
    'Введите числовой ID в Telegram. Человек увидит его, открыв это приложение.',
  'Fill in the name, address, port and password — none of them can contain spaces.':
    'Заполните имя, адрес, порт и пароль. Пробелов в них быть не должно.',
  "Only its author or an admin can change someone's note.":
    'Чужую заметку может менять только её автор или админ.',
  'Only the owner can grant rcon.':
    'Право «Консоль» может выдать только владелец.',
  'Only the owner can grant update.':
    'Право «Обновить бота» может выдать только владелец.',
  "Self-update isn't available on this install — re-run install.sh to enable it.":
    'На этой установке самообновление недоступно. Чтобы включить, запустите install.sh ещё раз.',
  'Someone else has dealt with this report already.':
    'Этой жалобой уже занялся кто-то другой.',
  "That player isn't connected any more.": 'Этот игрок уже вышел.',
  "That's not a valid setting name.": 'Такого имени настройки быть не может.',
  "That's the only route left — add another one first.":
    'Это последний маршрут. Сначала добавьте другой.',
  'The duration must be between 1 minute and a year.':
    'Срок должен быть от минуты до года.',
  'The new expiry must be in the future — or lift the ban instead.':
    'Новый срок должен быть в будущем. Или снимите бан.',
  'There are no relays — add one before turning direct access off.':
    'Релеев нет. Добавьте хотя бы один, прежде чем выключать прямой доступ.',
  "They're not on the list any more.": 'Этого человека уже нет в списке.',
  "This can't be done right now.": 'Сейчас это сделать нельзя.',
  "This server's log is set in the bot's config file. To manage it here, remove COD2_LOG_PATH from .env and restart the bot.":
    'Журнал этого сервера задан в конфиге бота. Чтобы управлять им здесь, уберите COD2_LOG_PATH из .env и перезапустите бота.',
  'Type a command (up to 512 characters).':
    'Введите команду (до 512 символов).',
  "You can't change your own permissions.": 'Свои права менять нельзя.',
  "You can't change the owner.": 'Владельца менять нельзя.',
  "You can't change another admin.": 'Другого админа менять нельзя.',
  Export: 'Экспорт',
  Import: 'Импорт',
  Copy: 'Копировать',
  Check: 'Проверить',
  'Copied.': 'Скопировано.',
  'Imported.': 'Импортировано.',
  'Select the text and copy it by hand.':
    'Выделите текст и скопируйте вручную.',
  "That isn't a function pack.": 'Это не набор функций.',
  'Copy this and paste it into Import on another bot, or keep it as a backup.':
    'Скопируйте это и вставьте в «Импорт» на другом боте или сохраните как резервную копию.',
  'Paste a pack, or choose its file. Look it over before you import it: every step is a command your server will run.':
    'Вставьте набор или выберите его файл. Просмотрите его перед импортом: каждый шаг — это команда, которую выполнит ваш сервер.',
  'Replace functions I already have with the same id':
    'Заменять функции с тем же идентификатором',
  New: 'Новая',
  'Replaces the one you have': 'Заменит вашу',
  'Already here: kept as it is': 'Уже есть: остаётся как есть',
  'The pack has no functions.': 'В наборе нет функций.',
  'What it is': 'Что это',
  'Button on the dashboard': 'Кнопка на главной',
  'Action on a player': 'Действие над игроком',
  'What it controls': 'Чем управляет',
  'Server setting (cvar)': 'Настройка сервера (cvar)',
  'Shown as': 'Показывать как',
  'Value when on': 'Значение «вкл.»',
  'Value when off': 'Значение «выкл.»',
  'Anything that needs a player can only be tried once it is saved, with a player picked.':
    'Всё, что требует игрока, можно проверить только после сохранения, выбрав игрока.',
  On: 'Вкл.',
  'Custom settings': 'Свои настройки',
  "The server didn't say what it is set to.":
    'Сервер не сообщил текущее значение.',
  Custom: 'Свои функции',
  'Custom functions': 'Свои функции',
  "Buttons for what your server's mod adds":
    'Кнопки для того, что добавляет мод вашего сервера',
  'New function': 'Новая функция',
  'Edit function': 'Изменить функцию',
  Title: 'Название',
  Id: 'Идентификатор',
  "Lower case letters, digits and -. Can't be changed later.":
    'Строчные буквы, цифры и «-». Потом изменить нельзя.',
  Description: 'Описание',
  'All servers': 'Все серверы',
  'Who may run it': 'Кто может запускать',
  'Anyone who can run functions': 'Все, кто может запускать функции',
  'Ask for confirmation before running':
    'Спрашивать подтверждение перед запуском',
  Enabled: 'Включена',
  Disabled: 'Выключена',
  'What it asks': 'Что спрашивает',
  Label: 'Подпись',
  Type: 'Тип',
  Text: 'Текст',
  Number: 'Число',
  Choice: 'Выбор',
  'On / off': 'Вкл. / выкл.',
  Player: 'Игрок',
  Smallest: 'Наименьшее',
  Largest: 'Наибольшее',
  'Longest text': 'Самый длинный текст',
  Options: 'Варианты',
  'One per line: the value, then its label.':
    'По одному в строке: значение, затем подпись.',
  'Add a question': 'Добавить вопрос',
  'What it sends': 'Что отправляет',
  'One RCON command per step, run in order. Write {name} where an answer goes: text is quoted for you.':
    'Одна RCON-команда на шаг, по порядку. Пишите {name} там, куда подставляется ответ: текст в кавычки берётся сам.',
  'Add a step': 'Добавить шаг',
  'Try it': 'Проверить',
  'Show the commands': 'Показать команды',
  'Nothing is sent to the server from here.':
    'Отсюда на сервер ничего не отправляется.',
  "Describe what your server's mod adds — a command, say — and it becomes a button on the dashboard.":
    'Опишите, что добавляет мод вашего сервера, например команду, и она станет кнопкой на главной.',
  'No custom functions yet.': 'Своих функций пока нет.',
  'Deleted.': 'Удалено.',
  'Delete this function?': 'Удалить функцию?',
  'Run this on the server now?': 'Запустить это на сервере сейчас?',
  'There is no such function.': 'Такой функции нет.',
  'A step is one command: no line breaks or ";". Add another step instead.':
    'Шаг — это одна команда: без переводов строки и «;». Добавьте ещё один шаг.',
};

/** For texts with something variable in them: the first match wins. */
export const RU_PATTERNS: readonly [RegExp, (...groups: string[]) => string][] =
  [
    // Times and counts
    [/^(\d+[mhd])$/, ruSpan],
    [/^(.+) ago$/, (span) => `${ruSpan(span)} назад`],
    [/^~(\d+) min left$/, (minutes) => `~${minutes} мин`],
    [/^(.+) left$/, (span) => `осталось ${ruSpan(span)}`],
    [/^lifted (.+)$/, (ago) => `снят ${ago}`],
    [/^expires in (.+)$/, (span) => `истекает через ${ruSpan(span)}`],
    [/^(\d+) players$/, players],
    [/^(\d+) open$/, (count) => `открытых: ${count}`],
    [
      /^(.+): (\d+) of (\d+) done\.$/,
      (action, done, total) => `${action}: выполнено ${done} из ${total}.`,
    ],
    [/^(.+): done\.$/, (title) => `${title}: готово.`],
    [
      /^(.+) needs a confirmation\.$/,
      (title) => `«${title}» требует подтверждения.`,
    ],
    [
      /^(.+) will disappear from the dashboard\. What it did stays in the audit log\.$/,
      (title) =>
        `«${title}» пропадёт с главной. Что она делала, останется в журнале.`,
    ],
    [/^client (\d+)$/, (num) => `клиент ${num}`],
    [/^Works, (\d+) ms$/, (ms) => `Работает, ${ms} мс`],
    [/^· live$/, () => '· на связи'],
    [/^Unbanned (\d+)\.$/, (count) => `Разбанено: ${count}.`],

    [
      /^Players over the last (\d+) hours, peak (\d+), average (.+)$/,
      (hours, peak, average) =>
        `Игроки за ${hours} ч, пик ${peak}, в среднем ${average}`,
    ],

    // Confirmations
    [/^Ban (\d+) players\?$/, (count) => `Забанить игроков: ${count}?`],
    [/^Ban (.+)\?$/, (name) => `Забанить ${name}?`],
    [/^Unban (\d+) players\?$/, (count) => `Разбанить игроков: ${count}?`],
    [/^Unban (.+)\?$/, (target) => `Разбанить ${target}?`],
    [/^Remove (.+)\?$/, (name) => `Убрать ${name}?`],
    [/^Remove (.+)$/, (name) => `Убрать ${name}`],
    [/^Change (.+)$/, (name) => `Изменить ${name}`],
    [/^Update to (.+)\?$/, (tag) => `Обновить до ${tag}?`],
    [/^Update to (.+)…$/, (tag) => `Обновить до ${tag}…`],
    [/^Update (.+)$/, (alias) => `Изменить ${alias}`],
    [/^Switch to (.+)\?$/, (map) => `Сменить карту на ${map}?`],
    [
      /^Mark the report on (.+) as handled\.$/,
      (name) => `Отметить жалобу на ${name} как решённую.`,
    ],
    [/^Game log of (.+)$/, (alias) => `Журнал игры сервера ${alias}`],
    [
      /^The mode changes from (.+) to (.+)\.$/,
      (from, to) => `Режим сменится с ${from} на ${to}.`,
    ],
    [
      /^(.+\.) The mode changes from (.+) to (.+)\.$/,
      (first, from, to) =>
        `${RU_TEXT[first] ?? first} Режим сменится с ${from} на ${to}.`,
    ],
    [
      /^Unbanned\. (.+) didn't answer, so its ban\.txt may still block them — try again later\.$/,
      (alias) =>
        `Разбанен. ${alias} не ответил, поэтому его ban.txt ещё может блокировать игрока. Повторите позже.`,
    ],
    [
      /^No ban matches "(.+)"\.$/,
      (query) => `По запросу «${query}» банов нет.`,
    ],
    [/^No map matches "(.+)"\.$/, (query) => `По запросу «${query}» карт нет.`],
    [
      /^Nobody matches "(.*)"\.$/,
      (query) => `По запросу «${query}» никого нет.`,
    ],
    [
      /^No chat: send \/bindserver (.+) private in your admins' group$/,
      (alias) =>
        `Чат не привязан: отправьте /bindserver ${alias} private в группе админов`,
    ],

    // Alerts
    [
      /^New report on (.+) \((.+)\)$/,
      (name, server) => `Новая жалоба на ${name} (${server})`,
    ],
    [
      /^Watched player joined: (.+)$/,
      (name) => `Зашёл игрок из списка наблюдения: ${name}`,
    ],

    // Moderation results
    [
      /^IP temp-banned \(GUID unavailable\) (.+) for (\S+)\.$/,
      (name, span) => `${name} забанен по IP на ${ruSpan(span)} (нет GUID).`,
    ],
    [
      /^IP-banned \(GUID unavailable\) (.+)\.$/,
      (name) => `${name} забанен по IP (нет GUID).`,
    ],
    [/^Kicked (.+)\.$/, (name) => `${name} кикнут.`],
    [
      /^Temp-banned (.+) for (\S+)\.$/,
      (name, span) => `${name} забанен на ${ruSpan(span)}.`,
    ],
    [/^Banned (.+)\.$/, (name) => `${name} забанен.`],
    [/^Sent to (.+)\.$/, (name) => `Отправлено игроку ${name}.`],
    [
      /^Cannot (\w+) (.+): no GUID and no known IP to fall back to\.$/,
      (_kind, name) =>
        `Нельзя наказать ${name}: нет ни GUID, ни известного IP.`,
    ],
    [
      /^(.+) isn't in slot (\d+) any more — refresh the list\.$/,
      (who, num) => `${who} больше не в слоте ${num}. Обновите список.`,
    ],

    // Maps and level commands
    [/^Changing map to (.+)…$/, (map) => `Меняем карту на ${map}…`],
    [
      /^Restarting the map…( (.+) is back up\.)?$/,
      (_rest, alias) =>
        alias
          ? `Карта перезапущена, ${alias} снова в сети.`
          : 'Перезапускаем карту…',
    ],
    [
      /^Restarting the round…( (.+) is back up\.)?$/,
      (_rest, alias) =>
        alias
          ? `Раунд перезапущен, ${alias} снова в сети.`
          : 'Перезапускаем раунд…',
    ],
    [
      /^Moving to the next map…( (.+) is back up\.)?$/,
      () => 'Переходим к следующей карте…',
    ],
    [/^Now on (.+)\.$/, (map) => `Сейчас идёт ${map}.`],
    [
      /^(.+) is still on (.+)\. If the rotation has other maps, try again\.$/,
      (alias, map) =>
        `${alias} всё ещё на карте ${map}. Если в ротации есть другие карты, повторите.`,
    ],
    [
      /^Sent, but (.+) hasn't come back yet\. Check it in a moment\.$/,
      (alias) =>
        `Отправлено, но ${alias} ещё не вернулся. Проверьте чуть позже.`,
    ],
    [
      /^(.+) didn't take the whole rotation, so the old one was put back\. Try fewer maps\.$/,
      (alias) =>
        `${alias} не принял ротацию целиком, поэтому старая возвращена. Попробуйте меньше карт.`,
    ],
    [
      /^(.+) is in the rotation twice with the same mode\.$/,
      (map) => `${map} дважды в ротации с одним и тем же режимом.`,
    ],
    [
      /^A rotation needs between 1 and (\d+) maps\.$/,
      (max) => `В ротации должно быть от 1 до ${max} карт.`,
    ],
    [
      /^(.+) has no game mode "(.+)"\.$/,
      (alias, mode) => `На ${alias} нет режима «${mode}».`,
    ],
    [
      /^There's no map "(.+)" on (.+)\.$/,
      (map, alias) => `На ${alias} нет карты «${map}».`,
    ],

    // Bans
    [
      /^(IP|GUID) (.+) banned( for (\S+))?\. If they're online, they're kicked within seconds\.$/,
      (kind, value, _for, span) =>
        `${kind} ${value} забанен${span ? ` на ${ruSpan(span)}` : ''}. Если игрок на сервере, его кикнет через несколько секунд.`,
    ],
    [
      /^Pick between 1 and (\d+) bans to lift\.$/,
      (max) => `Выберите от 1 до ${max} банов.`,
    ],
    [
      /^(.+) didn't answer, so its ban\.txt may still block this player after the ban expires\. Unban them then if they still can't join\.$/,
      (alias) =>
        `${alias} не ответил, поэтому его ban.txt может блокировать игрока и после окончания бана. Если игрок не сможет зайти, разбаньте его.`,
    ],

    // Admins and permissions
    [/^(\d+) is on the list already\.$/, (id) => `${id} уже есть в списке.`],
    [
      /^This needs the (.+) permission\.$/,
      (id) => `Нужно право «${permissionRu(id)}».`,
    ],
    [
      /^Only the owner can grant ([a-z0-9.]+)\.$/,
      (id) => `Право «${permissionRu(id)}» может выдать только владелец.`,
    ],
    [
      /^You can't grant ([a-z0-9.]+)\.$/,
      (id) => `Вы не можете выдать право «${permissionRu(id)}».`,
    ],
    [
      /^Unknown permission: ([a-z0-9.]+)\.$/,
      (id) => `Неизвестное право: «${permissionRu(id)}».`,
    ],
    [
      /^You're not an admin of this bot\. Ask the owner to add you \(your Telegram ID is (\d+)\)\.$/,
      (id) =>
        `Вы не админ этого бота. Попросите владельца добавить вас (ваш ID в Telegram: ${id}).`,
    ],

    // Servers
    [
      /^Server "(.+)" (added|updated): (\d+) players on (.+)\.$/,
      (alias, what, count, map) =>
        `Сервер «${alias}» ${what === 'added' ? 'добавлен' : 'изменён'}: ${players(count)}, карта ${map === 'an unknown map' ? 'неизвестна' : map}.`,
    ],
    [/^Server "(.+)" removed\.$/, (alias) => `Сервер «${alias}» убран.`],
    [
      /^"(.+)" is now the default server\.$/,
      (alias) => `«${alias}» теперь основной сервер.`,
    ],
    [
      /^There's no server "(.+)" any more\.$/,
      (alias) => `Сервера «${alias}» больше нет.`,
    ],
    [
      /^"(.+)" comes from the bot's config file and would come back on the next restart, so it can't be removed here\.$/,
      (alias) =>
        `«${alias}» задан в конфиге бота и вернётся при следующем запуске, поэтому убрать его отсюда нельзя.`,
    ],
    [
      /^"(.+)" comes from the bot's config file, so it can't be changed here\..*$/,
      (alias) =>
        `«${alias}» задан в конфиге бота, поэтому менять его здесь нельзя. Выберите другое имя или измените его через install.sh --config на машине бота.`,
    ],
    [
      /^No answer from (.+)\. Check the address and port, and that the server is running\. Nothing was saved\.$/,
      (address) =>
        `${address} не отвечает. Проверьте адрес, порт и что сервер запущен. Ничего не сохранено.`,
    ],
    [
      /^(.+) answered, but rejected the RCON password\. Nothing was saved\.$/,
      (address) =>
        `${address} ответил, но не принял пароль RCON. Ничего не сохранено.`,
    ],
    [/^Now reading (.+)\.$/, (path) => `Теперь читается ${path}.`],
    [
      /^Stopped reading the log of "(.+)"\.$/,
      (alias) => `Журнал «${alias}» больше не читается.`,
    ],
    [
      /^(\S+) set\. A server restart can undo it unless it's in the config too\.$/,
      (name) =>
        `${name} задана. После перезапуска сервера значение может пропасть, если его нет и в конфиге.`,
    ],

    // VPN and relays
    [/^(.+) is already exempt\.$/, (entry) => `${entry} уже в исключениях.`],
    [
      /^AS(\d+) is already marked as VPN\.$/,
      (asn) => `AS${asn} уже отмечена как VPN.`,
    ],
    [
      /^Couldn't find the provider network for (.+)\. Add it by ASN instead, e\.g\. AS202226\.$/,
      (ip) =>
        `Не удалось найти сеть провайдера для ${ip}. Добавьте её по ASN, например AS202226.`,
    ],
    [/^(.+) is already known\.$/, (name) => `${name} уже известен.`],
    [
      /^(.+) already has GUID (\d+)\.$/,
      (name, guid) => `У ${name} уже есть GUID ${guid}.`,
    ],
    [
      /^(.+) added to (.+)\.$/,
      (added, name) => `${added} добавлено игроку ${name}.`,
    ],
    [
      /^(.+) is now a known player \((.+)\)\.$/,
      (name, ids) => `${name} теперь известный игрок (${ids}).`,
    ],
    [
      /^(.+) is already known on AS(\d+)\.$/,
      (name, asn) => `${name} уже известен в AS${asn}.`,
    ],
    [
      /^AS(\d+) added to (.+)\.$/,
      (asn, name) => `AS${asn} добавлена игроку ${name}.`,
    ],
    [
      /^(.+) is now a known player on AS(\d+)\.$/,
      (name, asn) => `${name} теперь известный игрок (AS${asn}).`,
    ],
    [
      /^(.+) already has AS(\d+)\.$/,
      (name, asn) => `У ${name} уже есть AS${asn}.`,
    ],
    [
      /^Couldn't find the provider network for (.+)\. Use an ASN instead, e\.g\. AS12389\.$/,
      (ip) =>
        `Не удалось найти сеть провайдера для ${ip}. Укажите ASN, например AS12389.`,
    ],
    [/^(.+) is already in the list\.$/, (url) => `${url} уже в списке.`],
    [
      /^Couldn't reach Telegram through (.+) \((.+)\)\. Nothing was changed\.$/,
      (url, error) =>
        `Через ${url} не удалось подключиться к Telegram (${error}). Ничего не изменено.`,
    ],

    // Self-update
    [
      /^Applying (.+)… the bot restarts shortly and rolls back by itself if the new version fails to start\.$/,
      (tag) =>
        `Ставим ${tag}… Бот скоро перезапустится. Если новая версия не запустится, он сам вернётся на старую.`,
    ],
    [
      /^The latest version is (.+) now\. Look it over and try again\.$/,
      (tag) =>
        `Теперь последняя версия ${tag}. Посмотрите, что в ней нового, и повторите.`,
    ],
    [
      /^(.+) is required\.$/,
      (field) => `Нужно указать: ${REQUIRED[field] ?? field}.`,
    ],
  ];
