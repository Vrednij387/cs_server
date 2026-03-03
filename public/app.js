document.addEventListener('alpine:init', () => {
  Alpine.data('csPanel', () => ({
    // Auth
    authenticated: false,
    password: '',
    loginError: '',
    loginLoading: false,

    // Navigation
    currentTab: 'dashboard',
    sidebarOpen: false,

    // Server status
    server: {
      online: false,
      uptime: null,
      since: null,
      map: null,
      hostname: null,
      players_count: 0,
      max_players: 0,
      rcon_connected: false,
    },
    serverLoading: false,

    // Dashboard
    quickChatMsg: '',
    quickRconCmd: '',
    quickMapSelect: '',
    recentActions: [],
    serverSettings: { hostname: '', password: '', maxplayers: '' },
    showSettingsModal: false,

    // Players
    players: [],
    playersLoading: false,
    playerSearch: '',
    playerSort: 'name',
    playerSortDir: 'asc',

    // Bans
    bans: [],
    bansLoading: false,
    showBanModal: false,
    banForm: { id: '', steamid: '', name: '', reason: '', duration: 30 },
    showManualBanModal: false,
    manualBanForm: { steamid: '', name: '', reason: '', duration: 0 },

    // Maps
    maps: [],
    mapsLoading: false,
    mapFilter: '',
    mapCategory: 'all',
    showVoteModal: false,
    voteMaps: [],
    voteStatus: null,

    // Stats
    topPlayers: [],
    onlineHistory: [],
    peakPlayers: 0,
    statsChart: null,
    statsRange: 24,
    statsPlayerSearch: '',

    // Console
    consoleLines: [],
    consoleCommand: '',
    consoleWs: null,
    consoleConnected: false,
    consoleFilter: '',
    commandHistory: [],
    commandHistoryIdx: -1,

    // Fun modes
    funStatus: null,
    funConfig: {
      autorestartRounds: 15,
      turboRoundtime: 1,
      turboMoney: 16000,
    },
    showFunConfigModal: false,
    pendingFunMode: null,

    // Toasts
    toasts: [],
    toastId: 0,

    // Polling
    _pollInterval: null,

    // ===== INIT =====
    async init() {
      await this.checkAuth();
      if (this.authenticated) this.onLogin();
    },

    onLogin() {
      this.fetchStatus();
      this.fetchPlayers();
      this._pollInterval = setInterval(() => {
        this.fetchStatus();
        if (this.currentTab === 'players') this.fetchPlayers();
      }, 10000);
    },

    // ===== AUTH =====
    async checkAuth() {
      try {
        const res = await fetch('/api/auth/check');
        const data = await res.json();
        this.authenticated = data.authenticated;
      } catch {
        this.authenticated = false;
      }
    },

    async login() {
      this.loginError = '';
      this.loginLoading = true;
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: this.password }),
        });
        const data = await res.json();
        if (data.success) {
          this.authenticated = true;
          this.password = '';
          this.onLogin();
        } else {
          this.loginError = data.error || 'Помилка входу';
        }
      } catch {
        this.loginError = 'Помилка з\'єднання';
      }
      this.loginLoading = false;
    },

    async logout() {
      await fetch('/api/auth/logout');
      this.authenticated = false;
      if (this._pollInterval) clearInterval(this._pollInterval);
      this.disconnectConsole();
    },

    // ===== NAVIGATION =====
    switchTab(tab) {
      this.currentTab = tab;
      this.sidebarOpen = false;
      if (tab === 'players') { this.fetchPlayers(); this.fetchBans(); }
      if (tab === 'maps') this.fetchMaps();
      if (tab === 'stats') this.fetchStats();
      if (tab === 'console') this.connectConsole();
      if (tab === 'funmodes') this.fetchFunStatus();
    },

    // ===== SERVER =====
    async fetchStatus() {
      try {
        const res = await fetch('/api/server/status');
        if (res.status === 401) { this.authenticated = false; return; }
        const data = await res.json();
        this.server = { ...this.server, ...data };
      } catch {}
    },

    async serverAction(action) {
      this.serverLoading = true;
      const names = { start: 'запуск', stop: 'зупинку', restart: 'перезапуск' };
      try {
        const res = await fetch(`/api/server/${action}`, { method: 'POST' });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`Сервер: ${names[action] || action} надіслано`, 'success');
          this.logAction(`Сервер: ${names[action] || action}`);
          setTimeout(() => this.fetchStatus(), 3000);
        }
      } catch (err) {
        this.toast('Дія не вдалась: ' + err.message, 'error');
      }
      this.serverLoading = false;
    },

    // ===== DASHBOARD — Quick Actions =====
    async sendQuickChat() {
      const msg = this.quickChatMsg.trim();
      if (!msg) return;
      try {
        await fetch('/api/console/say', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: msg }),
        });
        this.toast('Повідомлення надіслано в чат', 'success');
        this.logAction(`Чат: "${msg}"`);
        this.quickChatMsg = '';
      } catch {
        this.toast('Не вдалося надіслати повідомлення', 'error');
      }
    },

    async sendQuickRcon() {
      const cmd = this.quickRconCmd.trim();
      if (!cmd) return;
      try {
        const res = await fetch('/api/console/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd }),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`RCON: ${data.response || '(OK)'}`, 'success');
          this.logAction(`RCON: ${cmd}`);
        }
        this.quickRconCmd = '';
      } catch {
        this.toast('RCON команда не вдалась', 'error');
      }
    },

    async quickChangeMap() {
      const map = this.quickMapSelect;
      if (!map) return;
      try {
        const res = await fetch('/api/maps/change', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ map }),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`Зміна на ${map}...`, 'success');
          this.logAction(`Карта: ${map}`);
          setTimeout(() => this.fetchStatus(), 5000);
        }
      } catch {
        this.toast('Не вдалося змінити карту', 'error');
      }
      this.quickMapSelect = '';
    },

    settingsLoading: false,

    async openSettings() {
      // Load saved values from server.cfg
      try {
        const res = await fetch('/api/server/settings');
        if (res.ok) {
          const data = await res.json();
          this.serverSettings = {
            hostname: data.hostname || this.server.hostname || '',
            password: data.password || '',
            maxplayers: data.maxplayers || this.server.max_players || '',
          };
        }
      } catch {
        this.serverSettings = {
          hostname: this.server.hostname || '',
          password: '',
          maxplayers: this.server.max_players || '',
        };
      }
      this.showSettingsModal = true;
    },

    async applyServerSettings() {
      this.settingsLoading = true;
      try {
        const res = await fetch('/api/server/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.serverSettings),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`Застосовано ${data.applied} налаштувань (збережено в server.cfg)`, 'success');
          this.logAction('Налаштування сервера оновлено');
          this.showSettingsModal = false;
          setTimeout(() => this.fetchStatus(), 2000);
        }
      } catch (err) {
        this.toast('Помилка збереження: ' + err.message, 'error');
      }
      this.settingsLoading = false;
    },

    async rconExecSilent(cmd) {
      try {
        await fetch('/api/console/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd }),
        });
      } catch {}
    },

    logAction(text) {
      this.recentActions.unshift({ text, time: new Date().toLocaleTimeString() });
      if (this.recentActions.length > 20) this.recentActions.pop();
    },

    // ===== PLAYERS =====
    async fetchPlayers() {
      this.playersLoading = true;
      try {
        const res = await fetch('/api/players');
        if (res.ok) this.players = await res.json();
      } catch {}
      this.playersLoading = false;
    },

    get filteredPlayers() {
      let list = [...this.players];
      if (this.playerSearch) {
        const q = this.playerSearch.toLowerCase();
        list = list.filter(p => p.name.toLowerCase().includes(q) || p.steamid.toLowerCase().includes(q));
      }
      list.sort((a, b) => {
        let va = a[this.playerSort], vb = b[this.playerSort];
        if (typeof va === 'string') va = va.toLowerCase();
        if (typeof vb === 'string') vb = vb.toLowerCase();
        if (va < vb) return this.playerSortDir === 'asc' ? -1 : 1;
        if (va > vb) return this.playerSortDir === 'asc' ? 1 : -1;
        return 0;
      });
      return list;
    },

    toggleSort(col) {
      if (this.playerSort === col) {
        this.playerSortDir = this.playerSortDir === 'asc' ? 'desc' : 'asc';
      } else {
        this.playerSort = col;
        this.playerSortDir = 'asc';
      }
    },

    sortIcon(col) {
      if (this.playerSort !== col) return '';
      return this.playerSortDir === 'asc' ? ' ▲' : ' ▼';
    },

    async kickPlayer(player) {
      if (!confirm(`Кікнути "${player.name}"?`)) return;
      try {
        const res = await fetch('/api/players/kick', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: player.id, reason: 'Kicked by admin' }),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`${player.name} кікнуто`, 'success');
          this.logAction(`Кік: ${player.name}`);
          this.fetchPlayers();
        }
      } catch {
        this.toast('Не вдалося кікнути', 'error');
      }
    },

    openBanModal(player) {
      this.banForm = { id: player.id, steamid: player.steamid, name: player.name, reason: '', duration: 30 };
      this.showBanModal = true;
    },

    async submitBan() {
      try {
        const res = await fetch('/api/players/ban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.banForm),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`${this.banForm.name} забанено`, 'success');
          this.logAction(`Бан: ${this.banForm.name}`);
          this.showBanModal = false;
          this.fetchPlayers();
          this.fetchBans();
        }
      } catch {
        this.toast('Не вдалося забанити', 'error');
      }
    },

    async submitManualBan() {
      if (!this.manualBanForm.steamid) { this.toast('SteamID обов\'язковий', 'error'); return; }
      try {
        const res = await fetch('/api/players/ban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.manualBanForm),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`${this.manualBanForm.steamid} забанено`, 'success');
          this.logAction(`Ручний бан: ${this.manualBanForm.steamid}`);
          this.showManualBanModal = false;
          this.manualBanForm = { steamid: '', name: '', reason: '', duration: 0 };
          this.fetchBans();
        }
      } catch {
        this.toast('Не вдалося забанити', 'error');
      }
    },

    async removeBan(steamid) {
      if (!confirm('Зняти цей бан?')) return;
      try {
        const res = await fetch(`/api/players/ban/${encodeURIComponent(steamid)}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast('Бан знято', 'success');
          this.logAction(`Розбан: ${steamid}`);
          this.fetchBans();
        }
      } catch {
        this.toast('Не вдалося розбанити', 'error');
      }
    },

    async fetchBans() {
      this.bansLoading = true;
      try {
        const res = await fetch('/api/players/bans');
        if (res.ok) this.bans = await res.json();
      } catch {}
      this.bansLoading = false;
    },

    async mutePlayer(player) {
      try {
        const res = await fetch('/api/players/mute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ steamid: player.steamid }),
        });
        const data = await res.json();
        this.toast(data.error || `${player.name} замучено`, data.error ? 'error' : 'success');
        if (!data.error) this.logAction(`Мут: ${player.name}`);
      } catch {
        this.toast('Не вдалося замутити', 'error');
      }
    },

    // ===== MAPS =====
    async fetchMaps() {
      this.mapsLoading = true;
      try {
        const [mapsRes, voteRes] = await Promise.all([
          fetch('/api/maps'),
          fetch('/api/maps/vote/status'),
        ]);
        if (mapsRes.ok) {
          const data = await mapsRes.json();
          this.maps = data.maps || [];
        }
        if (voteRes.ok) this.voteStatus = await voteRes.json();
      } catch {}
      this.mapsLoading = false;
    },

    get mapCategories() {
      const cats = new Set();
      this.maps.forEach(m => {
        const cat = typeof m === 'object' ? m.category : m.split('_')[0];
        if (cat) cats.add(cat);
      });
      const order = ['all', 'de', 'cs', '2on2', 'fy', 'as', 'other'];
      const sorted = [...cats].sort((a, b) => {
        const ai = order.indexOf(a), bi = order.indexOf(b);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      });
      return ['all', ...sorted];
    },

    mapCategoryLabel(cat) {
      const labels = { all: 'Всі', de: 'Bomb (de_)', cs: 'Hostage (cs_)', '2on2': '2 на 2', fy: 'FY', as: 'Assassination', other: 'Інше' };
      return labels[cat] || cat;
    },

    get filteredMaps() {
      let list = this.maps;
      if (this.mapCategory !== 'all') {
        list = list.filter(m => {
          const cat = typeof m === 'object' ? m.category : m.split('_')[0];
          return cat === this.mapCategory;
        });
      }
      if (this.mapFilter) {
        const q = this.mapFilter.toLowerCase();
        list = list.filter(m => {
          const name = typeof m === 'object' ? m.name : m;
          return name.toLowerCase().includes(q);
        });
      }
      return list;
    },

    getMapName(m) {
      return typeof m === 'object' ? m.name : m;
    },

    async changeMap(mapOrObj) {
      const map = typeof mapOrObj === 'object' ? mapOrObj.name : mapOrObj;
      if (!confirm(`Змінити карту на ${map}?`)) return;
      try {
        const res = await fetch('/api/maps/change', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ map }),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(`Зміна на ${map}...`, 'success');
          this.logAction(`Карта: ${map}`);
          setTimeout(() => this.fetchStatus(), 5000);
        }
      } catch {
        this.toast('Не вдалося змінити карту', 'error');
      }
    },

    toggleVoteMap(map) {
      const idx = this.voteMaps.indexOf(map);
      if (idx > -1) {
        this.voteMaps.splice(idx, 1);
      } else if (this.voteMaps.length < 5) {
        this.voteMaps.push(map);
      }
    },

    async startVote() {
      if (this.voteMaps.length < 2) { this.toast('Оберіть мінімум 2 карти', 'error'); return; }
      try {
        const res = await fetch('/api/maps/vote/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maps: this.voteMaps }),
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast('Голосування розпочато!', 'success');
          this.logAction('Голосування за карту');
          this.showVoteModal = false;
          this.voteMaps = [];
          this.fetchMaps();
        }
      } catch {
        this.toast('Не вдалося розпочати голосування', 'error');
      }
    },

    async endVote() {
      try {
        const res = await fetch('/api/maps/vote/end', { method: 'POST' });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(data.winner ? `Переможець: ${data.winner}` : 'Без переможця', 'success');
          this.logAction('Голосування завершено');
          this.fetchMaps();
        }
      } catch {
        this.toast('Не вдалося завершити голосування', 'error');
      }
    },

    // ===== STATS =====
    async fetchStats() {
      try {
        const [playersRes, onlineRes] = await Promise.all([
          fetch('/api/stats/players?limit=20'),
          fetch(`/api/stats/online?hours=${this.statsRange}`),
        ]);
        if (playersRes.ok) this.topPlayers = await playersRes.json();
        if (onlineRes.ok) {
          const data = await onlineRes.json();
          this.onlineHistory = data.history || [];
          this.peakPlayers = data.peak || 0;
          this.$nextTick(() => this.renderChart());
        }
      } catch {}
    },

    changeStatsRange(hours) {
      this.statsRange = hours;
      this.fetchStats();
    },

    get filteredTopPlayers() {
      if (!this.statsPlayerSearch) return this.topPlayers;
      const q = this.statsPlayerSearch.toLowerCase();
      return this.topPlayers.filter(p => p.name.toLowerCase().includes(q) || p.steamid.toLowerCase().includes(q));
    },

    renderChart() {
      const canvas = document.getElementById('onlineChart');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (this.statsChart) this.statsChart.destroy();

      const labels = this.onlineHistory.map(d => {
        const date = new Date(d.timestamp);
        return this.statsRange <= 24
          ? date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })
          : date.toLocaleDateString('uk-UA', { month: 'short', day: 'numeric', hour: '2-digit' });
      });
      const values = this.onlineHistory.map(d => d.count);

      const gradient = ctx.createLinearGradient(0, 0, 0, 250);
      gradient.addColorStop(0, 'rgba(0, 255, 136, 0.2)');
      gradient.addColorStop(1, 'rgba(0, 255, 136, 0)');

      this.statsChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels,
          datasets: [{
            label: 'Гравців онлайн',
            data: values,
            borderColor: '#00ff88',
            backgroundColor: gradient,
            fill: true,
            tension: 0.4,
            borderWidth: 2,
            pointRadius: 0,
            pointHitRadius: 10,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#111',
              titleColor: '#888',
              bodyColor: '#e0e0e0',
              borderColor: '#2a2a2a',
              borderWidth: 1,
            },
          },
          scales: {
            x: {
              grid: { color: 'rgba(255,255,255,0.05)' },
              ticks: { color: '#555', maxRotation: 0, maxTicksLimit: 12 },
            },
            y: {
              beginAtZero: true,
              grid: { color: 'rgba(255,255,255,0.05)' },
              ticks: { color: '#555', stepSize: 1 },
            },
          },
        },
      });
    },

    // ===== CONSOLE =====
    async connectConsole() {
      // Load history from DB first
      if (this.consoleLines.length === 0) {
        try {
          const res = await fetch('/api/console/log?limit=500');
          if (res.ok) {
            const history = await res.json();
            for (const line of history) {
              this.consoleLines.push({
                text: line.text,
                type: line.type,
                time: new Date(line.timestamp).toLocaleTimeString('uk-UA'),
              });
            }
            if (this.consoleLines.length > 0) {
              this.$nextTick(() => {
                const el = document.getElementById('consoleOutput');
                if (el) el.scrollTop = el.scrollHeight;
              });
            }
          }
        } catch {}
      }

      if (this.consoleWs && this.consoleWs.readyState === WebSocket.OPEN) return;

      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      this.consoleWs = new WebSocket(`${protocol}//${location.host}/ws`);

      this.consoleWs.onopen = () => {
        this.consoleConnected = true;
        this.addConsoleLine('Підключено до консолі сервера', 'info');
      };

      this.consoleWs.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          let type = 'log';
          let text = msg.data;
          if (msg.type === 'info') type = 'info';
          if (msg.type === 'error') type = 'error';
          if (msg.type === 'response') {
            type = 'response';
            text = `> ${msg.command}\n${msg.data}`;
          }
          this.addConsoleLine(text, type);
        } catch {
          this.addConsoleLine(event.data, 'log');
        }
      };

      this.consoleWs.onclose = () => {
        this.consoleConnected = false;
        this.addConsoleLine('Відключено від консолі', 'error');
      };

      this.consoleWs.onerror = () => {
        this.consoleConnected = false;
      };
    },

    disconnectConsole() {
      if (this.consoleWs) { this.consoleWs.close(); this.consoleWs = null; }
    },

    addConsoleLine(text, type = 'log') {
      this.consoleLines.push({ text, type, time: new Date().toLocaleTimeString('uk-UA') });
      if (this.consoleLines.length > 500) this.consoleLines = this.consoleLines.slice(-500);
      this.$nextTick(() => {
        const el = document.getElementById('consoleOutput');
        if (el) el.scrollTop = el.scrollHeight;
      });
    },

    get filteredConsoleLines() {
      if (!this.consoleFilter) return this.consoleLines;
      const q = this.consoleFilter.toLowerCase();
      return this.consoleLines.filter(l => l.text.toLowerCase().includes(q));
    },

    sendCommand() {
      const cmd = this.consoleCommand.trim();
      if (!cmd) return;
      this.commandHistory.unshift(cmd);
      if (this.commandHistory.length > 50) this.commandHistory.pop();
      this.commandHistoryIdx = -1;

      if (this.consoleWs && this.consoleWs.readyState === WebSocket.OPEN) {
        this.consoleWs.send(JSON.stringify({ type: 'command', data: cmd }));
        this.addConsoleLine(`$ ${cmd}`, 'command');
      } else {
        this.execCommandHttp(cmd);
      }
      this.consoleCommand = '';
    },

    consoleKeyHandler(e) {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.commandHistoryIdx < this.commandHistory.length - 1) {
          this.commandHistoryIdx++;
          this.consoleCommand = this.commandHistory[this.commandHistoryIdx];
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.commandHistoryIdx > 0) {
          this.commandHistoryIdx--;
          this.consoleCommand = this.commandHistory[this.commandHistoryIdx];
        } else {
          this.commandHistoryIdx = -1;
          this.consoleCommand = '';
        }
      }
    },

    async execCommandHttp(cmd) {
      try {
        const res = await fetch('/api/console/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd }),
        });
        const data = await res.json();
        if (data.error) {
          this.addConsoleLine(`Помилка: ${data.error}`, 'error');
        } else {
          this.addConsoleLine(`$ ${cmd}`, 'command');
          this.addConsoleLine(data.response, 'response');
        }
      } catch (err) {
        this.addConsoleLine(`Помилка: ${err.message}`, 'error');
      }
    },

    sendQuickConsoleCmd(cmd) {
      this.consoleCommand = cmd;
      this.sendCommand();
    },

    async sendChatMessage() {
      const msg = this.consoleCommand.trim();
      if (!msg) return;
      try {
        await fetch('/api/console/say', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: msg }),
        });
        this.addConsoleLine(`[ЧАТ] ${msg}`, 'info');
      } catch {
        this.toast('Не вдалося надіслати', 'error');
      }
      this.consoleCommand = '';
    },

    clearConsole() {
      this.consoleLines = [];
      // Only clears the view, DB history is preserved
    },

    // ===== FUN MODES =====
    async fetchFunStatus() {
      try {
        const res = await fetch('/api/fun/status');
        if (res.ok) this.funStatus = await res.json();
      } catch {}
    },

    openFunConfig(mode) {
      if (mode === 'autorestart' || mode === 'turbo') {
        this.pendingFunMode = mode;
        this.showFunConfigModal = true;
      } else {
        this.activateFunMode(mode);
      }
    },

    async activateFunMode(mode) {
      try {
        let body = undefined;
        if (mode === 'autorestart') {
          body = JSON.stringify({ rounds: this.funConfig.autorestartRounds });
        }
        const res = await fetch(`/api/fun/${mode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast(data.message || `${mode} активовано`, 'success');
          this.logAction(`Фан: ${mode}`);
          this.fetchFunStatus();
        }
      } catch {
        this.toast('Не вдалося активувати режим', 'error');
      }
      this.showFunConfigModal = false;
      this.pendingFunMode = null;
    },

    async resetFunModes() {
      if (!confirm('Скинути всі фан-режими до стандартних?')) return;
      try {
        const res = await fetch('/api/fun/reset', { method: 'POST' });
        const data = await res.json();
        if (data.error) {
          this.toast(data.error, 'error');
        } else {
          this.toast('Фан-режими скинуто', 'success');
          this.logAction('Фан-режими скинуто');
          this.fetchFunStatus();
        }
      } catch {
        this.toast('Не вдалося скинути', 'error');
      }
    },

    // ===== TOAST =====
    toast(message, type = 'success') {
      const id = ++this.toastId;
      this.toasts.push({ id, message, type });
      setTimeout(() => {
        const t = this.toasts.find(t => t.id === id);
        if (t) t.leaving = true;
        setTimeout(() => { this.toasts = this.toasts.filter(t => t.id !== id); }, 300);
      }, 3000);
    },

    // ===== HELPERS =====
    formatTime(ts) {
      if (!ts) return '—';
      return new Date(ts).toLocaleString('uk-UA');
    },

    formatDuration(minutes) {
      if (!minutes || minutes === 0) return 'Назавжди';
      if (minutes < 60) return `${minutes}хв`;
      if (minutes < 1440) return `${Math.floor(minutes / 60)}год ${minutes % 60}хв`;
      return `${Math.floor(minutes / 1440)}д`;
    },

    formatBanExpiry(ban) {
      if (ban.expires_at === 0) return 'Ніколи';
      const remaining = ban.expires_at - Date.now();
      if (remaining <= 0) return 'Закінчився';
      const mins = Math.floor(remaining / 60000);
      if (mins < 60) return `${mins}хв лишилось`;
      if (mins < 1440) return `${Math.floor(mins / 60)}год лишилось`;
      return `${Math.floor(mins / 1440)}д лишилось`;
    },
  }));
});
