import { DesktopBridge } from './desktopBridge.js';
import { getEditionConfig } from './editionConfig.js';
import { VALID_SLOT_IDS, sanitizeSlotName } from './saveMigration.js';
import { syncTopBannerBodyClass } from './uxHelpers.js';

const _ASL_PRESET_LABELS = {
  bottle: '瓶中站台',
  valley: '樱花溪谷',
  blank: '静谧碧海',
  starter: '潮音小岛',
  custom: '自建海岛',
};

function _aslSlotNumber(slotId) {
  const idx = VALID_SLOT_IDS.indexOf(slotId);
  return idx >= 0 ? idx + 1 : 1;
}

function _aslDefaultSlotTitle(slotId, presetName) {
  const num = _aslSlotNumber(slotId);
  const label = _ASL_PRESET_LABELS[presetName] || '海岛快照';
  return `${label} #${num}`;
}

function _aslFormatTimestamp(ts) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return '';
  const d = new Date(num);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function _aslFormatSummary(entry) {
  if (!entry || !entry.occupied) {
    return '空槽位 · 可保存当前海岛快照';
  }
  const s = entry.summary || {};
  const parts = [
    `陆地 ${s.landTiles ?? 0}`,
    `铁轨 ${s.railTiles ?? 0}`,
    `建筑 ${s.buildingCount ?? 0}`,
    `心愿 ${s.completedWishes ?? 0}`,
    `奇景 ${s.discoveredScenes ?? 0}`,
  ];
  const timeStr = _aslFormatTimestamp(entry.updatedAt || s.updatedAt);
  return timeStr ? `${parts.join(' · ')} · ${timeStr}` : parts.join(' · ');
}

export function installAppSaveSlotsMethods(proto) {
  Object.assign(proto, {
    _aslResetSlotUiState() {
      this._aslEditingSlotId = null;
      this._aslConfirmDeleteSlotId = null;
      if (this._aslConfirmDeleteTimer) {
        clearTimeout(this._aslConfirmDeleteTimer);
        this._aslConfirmDeleteTimer = null;
      }
    },

    _aslClearDeleteConfirm() {
      this._aslConfirmDeleteSlotId = null;
      if (this._aslConfirmDeleteTimer) {
        clearTimeout(this._aslConfirmDeleteTimer);
        this._aslConfirmDeleteTimer = null;
      }
    },

    bindSaveSlotsEvents() {
      const grid = document.getElementById('save-slots-grid');
      if (!grid || grid.dataset.slotsBound === '1') return;
      grid.dataset.slotsBound = '1';
      this._aslSlotsCache = [];
      this._aslEditingSlotId = null;
      this._aslConfirmDeleteSlotId = null;
      this._aslConfirmDeleteTimer = null;

      grid.addEventListener('click', async e => {
        const btn = e.target?.closest?.('button[data-slot-action]');
        if (!btn || btn.disabled) return;
        const action = btn.dataset.slotAction;
        const slotId = btn.dataset.slotId;
        if (!slotId) return;

        if (action === 'save') {
          this._aslResetSlotUiState();
          await this.saveCurrentToSlot(slotId);
          return;
        }
        if (action === 'load') {
          this._aslResetSlotUiState();
          await this.loadWorldFromSlot(slotId);
          return;
        }
        if (action === 'rename') {
          this._aslClearDeleteConfirm();
          this._aslEditingSlotId = slotId;
          this._aslRenderSlotsFromCache();
          const inp = grid.querySelector(`input[data-slot-rename-input="${slotId}"]`);
          if (inp) {
            inp.focus();
            inp.select();
          }
          return;
        }
        if (action === 'rename-confirm') {
          const inp = grid.querySelector(`input[data-slot-rename-input="${slotId}"]`);
          const nextName = inp ? inp.value : '';
          this._aslEditingSlotId = null;
          await this.renameSavedSlot(slotId, nextName);
          return;
        }
        if (action === 'rename-cancel') {
          this._aslEditingSlotId = null;
          this._aslRenderSlotsFromCache();
          return;
        }
        if (action === 'delete') {
          if (this._aslConfirmDeleteSlotId === slotId) {
            this._aslClearDeleteConfirm();
            await this.deleteSavedSlot(slotId);
          } else {
            this._aslClearDeleteConfirm();
            this._aslEditingSlotId = null;
            this._aslConfirmDeleteSlotId = slotId;
            this._aslRenderSlotsFromCache();
            this._aslConfirmDeleteTimer = setTimeout(() => {
              this._aslConfirmDeleteTimer = null;
              if (this._aslConfirmDeleteSlotId === slotId) {
                this._aslConfirmDeleteSlotId = null;
                this._aslRenderSlotsFromCache();
              }
            }, 4000);
          }
        }
      });

      grid.addEventListener('keydown', async e => {
        const inp = e.target?.closest?.('input[data-slot-rename-input]');
        if (!inp) return;
        const slotId = inp.dataset.slotRenameInput;
        if (e.key === 'Enter') {
          e.preventDefault();
          this._aslEditingSlotId = null;
          await this.renameSavedSlot(slotId, inp.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this._aslEditingSlotId = null;
          this._aslRenderSlotsFromCache();
        }
      });
    },

    _aslRenderSlotsFromCache() {
      const grid = document.getElementById('save-slots-grid');
      if (!grid) return;
      const slots = Array.isArray(this._aslSlotsCache) ? this._aslSlotsCache : [];
      grid.innerHTML = '';

      for (const entry of slots) {
        const card = document.createElement('div');
        card.className = `save-slot-card${entry.occupied ? ' occupied' : ' empty'}`;
        card.dataset.slotId = entry.slotId;

        const head = document.createElement('div');
        head.className = 'save-slot-head';

        const badge = document.createElement('span');
        badge.className = 'save-slot-badge';
        badge.textContent = `槽位 ${_aslSlotNumber(entry.slotId)}`;
        head.appendChild(badge);

        if (this._aslEditingSlotId === entry.slotId && entry.occupied) {
          const formWrap = document.createElement('div');
          formWrap.className = 'save-slot-rename-row';

          const inp = document.createElement('input');
          inp.type = 'text';
          inp.maxLength = 24;
          inp.className = 'save-slot-rename-input';
          inp.dataset.slotRenameInput = entry.slotId;
          inp.value = entry.name || '';
          inp.placeholder = '输入海岛名称（最多24字）';

          const okBtn = document.createElement('button');
          okBtn.type = 'button';
          okBtn.className = 'save-slot-btn primary';
          okBtn.dataset.slotAction = 'rename-confirm';
          okBtn.dataset.slotId = entry.slotId;
          okBtn.textContent = '确定';

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'save-slot-btn';
          cancelBtn.dataset.slotAction = 'rename-cancel';
          cancelBtn.dataset.slotId = entry.slotId;
          cancelBtn.textContent = '取消';

          formWrap.appendChild(inp);
          formWrap.appendChild(okBtn);
          formWrap.appendChild(cancelBtn);
          head.appendChild(formWrap);
        } else {
          const title = document.createElement('strong');
          title.className = 'save-slot-title';
          title.textContent = entry.occupied ? entry.name : '未保存';
          head.appendChild(title);
        }

        const summaryEl = document.createElement('div');
        summaryEl.className = 'save-slot-summary';
        summaryEl.textContent = _aslFormatSummary(entry);

        const actions = document.createElement('div');
        actions.className = 'save-slot-actions';

        const makeBtn = (label, action, extraClass = '', disabled = false) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `save-slot-btn${extraClass ? ` ${extraClass}` : ''}`;
          b.dataset.slotAction = action;
          b.dataset.slotId = entry.slotId;
          b.disabled = disabled;
          b.textContent = label;
          return b;
        };

        const isConfirmingDel = this._aslConfirmDeleteSlotId === entry.slotId;
        actions.appendChild(makeBtn('存入', 'save', 'primary', false));
        actions.appendChild(makeBtn('载入', 'load', '', !entry.occupied));
        actions.appendChild(makeBtn('改名', 'rename', '', !entry.occupied));
        actions.appendChild(
          makeBtn(
            isConfirmingDel ? '确认?' : '删除',
            'delete',
            isConfirmingDel ? 'danger confirm' : 'danger',
            !entry.occupied
          )
        );

        card.appendChild(head);
        card.appendChild(summaryEl);
        card.appendChild(actions);
        grid.appendChild(card);
      }
    },

    async renderSaveSlotsPanel() {
      if (!getEditionConfig().allowMultiSlots) {
        if (typeof document !== 'undefined') {
          document.getElementById('save-slots-section')?.classList.add('hidden');
        }
        return;
      }
      this._aslResetSlotUiState();
      try {
        const slots = await DesktopBridge.listSaveSlots();
        this._aslSlotsCache = Array.isArray(slots) ? slots : [];
      } catch {
        this._aslSlotsCache = VALID_SLOT_IDS.map(slotId => ({
          slotId,
          occupied: false,
          name: '',
          updatedAt: 0,
          summary: null,
        }));
      }
      this._aslRenderSlotsFromCache();
    },

    async saveCurrentToSlot(slotId) {
      this.syncPrefsToState('3d');
      const existing = (this._aslSlotsCache || []).find(s => s.slotId === slotId && s.occupied);
      const slotName = existing?.name
        ? sanitizeSlotName(existing.name, _aslDefaultSlotTitle(slotId, this.state.presetName))
        : _aslDefaultSlotTitle(slotId, this.state.presetName);
      const payload = this.state.serialize();
      const res = await DesktopBridge.saveToSlot(slotId, slotName, payload, this.state.postcards);
      if (!res || !res.ok) {
        this.showToast('⚠️', res?.error || '保存槽位失败');
        return false;
      }
      await this.renderSaveSlotsPanel();
      this.audio?.playBuildPop?.('build');
      this.showToast('💾', `已存入槽位「${res.meta?.name || slotName}」`);
      return true;
    },

    async loadWorldFromSlot(slotId) {
      const res = await DesktopBridge.loadFromSlot(slotId);
      if (!res || !res.ok || !res.save) {
        this.showToast('⚠️', res?.error || '该槽位暂无存档');
        return false;
      }
      if (!this.state.deserialize(res.save)) {
        this.showToast('⚠️', this.state.lastMigrationResult?.error || '槽位存档格式异常');
        return false;
      }
      if (Array.isArray(res.postcards)) {
        this.state.postcards = res.postcards;
      }
      if (this.growJob) {
        this.growJob = null;
        if (typeof document !== 'undefined') {
          document.getElementById('grow-banner')?.classList.add('hidden');
        }
        syncTopBannerBodyClass();
      }
      this.applyLoadedStateAndPrefs(true, { includeTiles: true, instantTravelers: true });
      this.scheduleAutoSave();
      if (typeof document !== 'undefined') {
        document.getElementById('modal-world')?.classList.add('hidden');
      }
      this.audio?.playDiscoveryChime?.();
      if (this.state.lastMigrationResult?.futureVersionWarning) {
        this.showToast('⚠️', '存档来自更新版本，已兼容载入');
      } else {
        this.showToast('📥', `已载入「${res.meta?.name || _aslDefaultSlotTitle(slotId, this.state.presetName)}」`);
      }
      return true;
    },

    async renameSavedSlot(slotId, newName) {
      const cleanName = sanitizeSlotName(newName, _aslDefaultSlotTitle(slotId, this.state.presetName));
      const res = await DesktopBridge.renameSaveSlot(slotId, cleanName);
      if (!res || !res.ok) {
        this.showToast('⚠️', res?.error || '重命名槽位失败');
        await this.renderSaveSlotsPanel();
        return false;
      }
      await this.renderSaveSlotsPanel();
      this.showToast('✏️', `槽位已改名为「${res.meta?.name || cleanName}」`);
      return true;
    },

    async deleteSavedSlot(slotId) {
      const res = await DesktopBridge.deleteSaveSlot(slotId);
      if (!res || !res.ok) {
        this.showToast('⚠️', res?.error || '删除槽位失败');
        await this.renderSaveSlotsPanel();
        return false;
      }
      await this.renderSaveSlotsPanel();
      this.audio?.playBuildPop?.('erase');
      this.showToast('🗑️', `已清空槽位 ${_aslSlotNumber(slotId)}`);
      return true;
    },
  });
}
