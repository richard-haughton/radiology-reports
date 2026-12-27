var _uid = null;
var _templates = [];
var _templateFolders = [];
var _pendingTemplateSelection = '';
var _unsubscribeTemplates = null;
var _unsubscribeTemplateFolders = null;
var _draftTemplatePhraseHandlingIds = null;
var _phraseHandlings = [];
var _phraseHandlingFolders = [];
var _pendingPhraseHandlingSelection = '';
var _unsubscribePhraseHandlings = null;
var _unsubscribePhraseHandlingFolders = null;
var _toastTimer = null;
var _reportHistory = [];
var _reportHistoryIndex = -1;
// Left in browsers by the removed learning feature; may contain pasted report text.
var RETIRED_STORAGE_KEYS = [
  'reportGenerator.desiredOutputDraft',
  'reportGenerator.desiredOutputLearningEnabled',
  'reportGenerator.adaptiveGuidanceByMode'
];
var AI_SELECTION_KEY = 'reportGenerator.aiSelection';
var AI_PROVIDER_CONFIG = {
  openai: {
    label: 'OpenAI',
    keyLabel: 'OpenAI API key',
    placeholder: 'sk-...',
    defaultModel: 'gpt-5.5',
    models: [
      { value: 'gpt-5.5', label: 'ChatGPT 5.5 (default)' },
      { value: 'gpt-5', label: 'ChatGPT 5' },
      { value: 'gpt-5-mini', label: 'ChatGPT 5 mini' },
      { value: 'gpt-4.5', label: 'GPT-4.5' },
      { value: 'gpt-4o', label: 'GPT-4o' },
      { value: 'gpt-4o-mini', label: 'GPT-4o mini' }
    ]
  },
  anthropic: {
    label: 'Claude / Anthropic',
    keyLabel: 'Claude / Anthropic API key',
    placeholder: 'sk-ant-...',
    defaultModel: 'claude-sonnet-5-5',
    models: [
      { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (default)' },
      { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { value: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
      { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }
    ]
  }
};

document.addEventListener('DOMContentLoaded', function() {
  // Dark mode
  var THEME_KEY = 'reportGenerator.theme';
  function applyTheme(dark) {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var toggleBtn = document.getElementById('btn-dark-toggle');
    if (toggleBtn) toggleBtn.textContent = dark ? '☀️' : '🌙';
  }
  var savedTheme = localStorage.getItem(THEME_KEY);
  var prefersDark = savedTheme ? savedTheme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(prefersDark);

  var darkToggleBtn = document.getElementById('btn-dark-toggle');
  if (darkToggleBtn) {
    darkToggleBtn.addEventListener('click', function() {
      var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      applyTheme(!isDark);
      localStorage.setItem(THEME_KEY, !isDark ? 'dark' : 'light');
    });
  }

  var signInBtn = document.getElementById('btn-google-sign-in');
  var signOutBtn = document.getElementById('btn-sign-out');

  if (signInBtn) {
    signInBtn.addEventListener('click', function() {
      var errEl = document.getElementById('auth-error');
      if (errEl) errEl.style.display = 'none';

      var provider = new firebase.auth.GoogleAuthProvider();
      appAuth.signInWithPopup(provider).catch(function(err) {
        if (errEl) {
          errEl.textContent = err && err.message ? err.message : 'Sign-in failed.';
          errEl.style.display = 'block';
        }
      });
    });
  }

  if (signOutBtn) {
    signOutBtn.addEventListener('click', function() {
      appAuth.signOut();
    });
  }

  bindReportEvents();
  initOpenAiKeyControls();
  initAiSettingsToggle();
  clearRetiredStorage();
  initDraftReview();
  initDraftSupport();

  appAuth.onAuthStateChanged(function(user) {
    if (!user) {
      teardownUserSubscriptions();
      _uid = null;
      document.getElementById('auth-screen').style.display = 'grid';
      document.getElementById('app').style.display = 'none';
      return;
    }

    _uid = user.uid;
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('app').style.display = 'block';
    document.getElementById('user-name').textContent = user.displayName || user.email || '';

    subscribeTemplates();
    subscribeTemplateFolders();
    subscribePhraseHandlings();
    subscribePhraseHandlingFolders();
  });
});

function bindReportEvents() {
  var templateSelect = document.getElementById('report-template-select');
  var templateFolderFilterSelect = document.getElementById('template-folder-filter-select');
  var createTemplateFolderBtn = document.getElementById('btn-create-template-folder');
  var importBtn = document.getElementById('btn-report-template-import');
  var importInput = document.getElementById('report-template-import-input');

  if (templateSelect) {
    templateSelect.addEventListener('change', function() {
      _pendingTemplateSelection = String(templateSelect.value || '').trim();
      populateTemplateEditorFromSelection();
      // Sync gen template select to match
      var genSelect = document.getElementById('gen-template-select');
      if (genSelect && genSelect.value !== templateSelect.value) {
        var opt = genSelect.querySelector('option[value="' + templateSelect.value.replace(/"/g, '\\"') + '"]');
        if (opt || !templateSelect.value) {
          genSelect.value = templateSelect.value;
        } else {
          renderGenerationTemplateOptions();
        }
      }
    });
  }

  if (templateFolderFilterSelect) {
    templateFolderFilterSelect.addEventListener('change', function() {
      var selected = getSelectedTemplate();
      var matchesFilter = selected && templateMatchesFolderFilter(selected);
      if (!matchesFilter) {
        _pendingTemplateSelection = '';
      }
      renderTemplateOptions();
    });
  }

  if (createTemplateFolderBtn) {
    createTemplateFolderBtn.addEventListener('click', handleCreateTemplateFolder);
  }

  if (importBtn && importInput) {
    importBtn.addEventListener('click', function() {
      importInput.click();
    });
    importInput.addEventListener('change', handleImportTemplateFile);
  }

  var saveBtn = document.getElementById('btn-save-manual-template');
  if (saveBtn) saveBtn.addEventListener('click', handleSaveTemplate);

  var deleteBtn = document.getElementById('btn-delete-manual-template');
  if (deleteBtn) deleteBtn.addEventListener('click', handleDeleteTemplate);

  var moveTemplateFolderBtn = document.getElementById('btn-move-template-folder');
  if (moveTemplateFolderBtn) moveTemplateFolderBtn.addEventListener('click', handleMoveTemplateFolder);

  var appendBtn = document.getElementById('btn-append-template-to-body');
  if (appendBtn) appendBtn.addEventListener('click', handleAppendTemplateToBody);

  var newTemplateBtn = document.getElementById('btn-new-template');
  if (newTemplateBtn) newTemplateBtn.addEventListener('click', handleNewTemplate);

  var createTemplateConfirmBtn = document.getElementById('btn-create-template-confirm');
  if (createTemplateConfirmBtn) createTemplateConfirmBtn.addEventListener('click', handleCreateTemplateConfirm);

  var createTemplateCancelBtn = document.getElementById('btn-create-template-cancel');
  if (createTemplateCancelBtn) {
    createTemplateCancelBtn.addEventListener('click', function() {
      var dialog = document.getElementById('create-template-dialog');
      if (dialog) dialog.close();
    });
  }

  var apiKeyHelpBtn = document.getElementById('btn-api-key-help');
  if (apiKeyHelpBtn) apiKeyHelpBtn.addEventListener('click', openApiKeyHelp);

  var apiKeyHelpCloseBtn = document.getElementById('btn-api-key-help-close');
  if (apiKeyHelpCloseBtn) {
    apiKeyHelpCloseBtn.addEventListener('click', function() {
      var dialog = document.getElementById('api-key-help-dialog');
      if (dialog) dialog.close();
    });
  }

  var createTemplateNameInput = document.getElementById('create-template-name');
  if (createTemplateNameInput) {
    createTemplateNameInput.addEventListener('keydown', function(event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      var bodyEl = document.getElementById('create-template-body');
      if (bodyEl) bodyEl.focus();
    });
  }

  var genFolderSelect = document.getElementById('gen-folder-select');
  if (genFolderSelect) {
    genFolderSelect.addEventListener('change', renderGenerationTemplateOptions);
  }

  var genTemplateSelect = document.getElementById('gen-template-select');
  if (genTemplateSelect) {
    genTemplateSelect.addEventListener('change', function() {
      var val = String(genTemplateSelect.value || '').trim();
      _pendingTemplateSelection = val;
      // Sync sidebar editor template select
      var editorSelect = document.getElementById('report-template-select');
      if (editorSelect) {
        var opt = val ? editorSelect.querySelector('option[value="' + val.replace(/"/g, '\\"') + '"]') : true;
        if (opt) {
          editorSelect.value = val;
        } else {
          // Clear stale sidebar selection when current sidebar filter does not contain the generator template.
          editorSelect.value = '';
        }
      }
      var selectedFromGenerator = _templates.find(function(t) { return t.id === val; }) || null;
      applyTemplateContextToGenerationFields(selectedFromGenerator);
      populateTemplateEditorFromSelection();
    });
  }

  var sidebarToggleBtn = document.getElementById('btn-toggle-sidebar');
  if (sidebarToggleBtn) {
    sidebarToggleBtn.addEventListener('click', function() {
      var layout = document.getElementById('report-layout');
      if (!layout) return;
      var isCollapsed = layout.classList.contains('sidebar-collapsed');
      if (isCollapsed) {
        layout.classList.remove('sidebar-collapsed');
        sidebarToggleBtn.textContent = '\u25c0';
        sidebarToggleBtn.title = 'Collapse sidebar';
      } else {
        layout.classList.add('sidebar-collapsed');
        sidebarToggleBtn.textContent = '\u25b6';
        sidebarToggleBtn.title = 'Expand sidebar';
      }
    });
  }

  var generateBtn = document.getElementById('btn-generate-report');
  if (generateBtn) generateBtn.addEventListener('click', handleGenerateReport);

  var useDirectBtn = document.getElementById('btn-use-template-direct');
  if (useDirectBtn) useDirectBtn.addEventListener('click', handleUseTemplateDirect);

  var copyBtn = document.getElementById('btn-copy-report');
  if (copyBtn) copyBtn.addEventListener('click', handleCopyReportOutput);

  var historyPrevBtn = document.getElementById('btn-report-history-prev');
  if (historyPrevBtn) historyPrevBtn.addEventListener('click', function () { navigateReportHistory(_reportHistoryIndex - 1); });

  var historyNextBtn = document.getElementById('btn-report-history-next');
  if (historyNextBtn) historyNextBtn.addEventListener('click', function () { navigateReportHistory(_reportHistoryIndex + 1); });

  var historyLatestBtn = document.getElementById('btn-report-history-latest');
  if (historyLatestBtn) historyLatestBtn.addEventListener('click', function () { navigateReportHistory(_reportHistory.length - 1); });

  var clearSavedKeyBtn = document.getElementById('btn-clear-ai-api-key');
  if (clearSavedKeyBtn) clearSavedKeyBtn.addEventListener('click', handleClearSavedOpenAiKey);

  var savePhraseBtn = document.getElementById('btn-save-phrase-handling');
  if (savePhraseBtn) savePhraseBtn.addEventListener('click', handleSavePhraseHandling);

  var deletePhraseBtn = document.getElementById('btn-delete-phrase-handling');
  if (deletePhraseBtn) deletePhraseBtn.addEventListener('click', handleDeletePhraseHandling);

  var phraseSelect = document.getElementById('phrase-handling-select');
  if (phraseSelect) {
    phraseSelect.addEventListener('change', function() {
      _pendingPhraseHandlingSelection = String(phraseSelect.value || '').trim();
      populatePhraseHandlingEditorFromSelection();
    });
  }

  var phraseFolderFilterSelect = document.getElementById('phrase-handling-folder-filter-select');
  if (phraseFolderFilterSelect) {
    phraseFolderFilterSelect.addEventListener('change', function() {
      var selected = getSelectedPhraseHandling();
      var matchesFilter = selected && phraseHandlingMatchesFolderFilter(selected);
      if (!matchesFilter) {
        _pendingPhraseHandlingSelection = '';
      }
      renderPhraseHandlingOptions();
    });
  }

  var createPhraseFolderBtn = document.getElementById('btn-create-phrase-handling-folder');
  if (createPhraseFolderBtn) {
    createPhraseFolderBtn.addEventListener('click', handleCreatePhraseHandlingFolder);
  }

  var phraseChecklist = document.getElementById('phrase-handling-checklist');
  if (phraseChecklist) {
    phraseChecklist.addEventListener('change', handlePhraseChecklistChange);
  }
}

function initOpenAiKeyControls() {
  var providerSelect = document.getElementById('ai-provider-select');
  var keyInput = document.getElementById('ai-api-key-input');
  var rememberCheckbox = document.getElementById('remember-ai-api-key');
  var keyLabel = document.getElementById('ai-api-key-label');
  var clearSavedKeyBtn = document.getElementById('btn-clear-ai-api-key');
  var modelSelect = document.getElementById('ai-model-input');
  if (!providerSelect || !keyInput || !rememberCheckbox || !keyLabel || !modelSelect) return;

  var rememberLabel = rememberCheckbox ? rememberCheckbox.closest('label') : null;

  function refreshForProvider(provider) {
    renderAiModelOptions(provider, modelSelect);
    var providerConfig = getAiProviderConfig(provider);
    keyInput.value = '';
    keyInput.disabled = false;
    keyInput.placeholder = providerConfig.placeholder || 'Enter your API key';
    keyLabel.textContent = providerConfig.keyLabel || 'API key';

    if (rememberCheckbox) {
      rememberCheckbox.checked = true;
      rememberCheckbox.disabled = true;
    }
    if (rememberLabel) {
      rememberLabel.style.display = '';
      rememberLabel.textContent = providerConfig.label + ' key is saved to your Firebase account';
    }
    if (clearSavedKeyBtn) clearSavedKeyBtn.style.display = '';
  }

  var savedSelection = loadAiSelection();
  if (savedSelection.provider && AI_PROVIDER_CONFIG[savedSelection.provider]) {
    providerSelect.value = savedSelection.provider;
  }

  providerSelect.addEventListener('change', function() {
    refreshForProvider(getSelectedAiProvider());
    saveAiSelection(getSelectedAiProvider(), getSelectedAiModel());
  });

  modelSelect.addEventListener('change', function() {
    saveAiSelection(getSelectedAiProvider(), getSelectedAiModel());
  });

  refreshForProvider(getSelectedAiProvider());
}

function loadAiSelection() {
  try {
    var parsed = JSON.parse(localStorage.getItem(AI_SELECTION_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return { provider: '', models: {} };
    return {
      provider: String(parsed.provider || ''),
      models: (parsed.models && typeof parsed.models === 'object') ? parsed.models : {}
    };
  } catch (err) {
    return { provider: '', models: {} };
  }
}

function saveAiSelection(provider, model) {
  try {
    var selection = loadAiSelection();
    selection.provider = provider;
    if (model) selection.models[provider] = model;
    localStorage.setItem(AI_SELECTION_KEY, JSON.stringify(selection));
  } catch (err) {
    // Ignore localStorage failures.
  }
}

function initAiSettingsToggle() {
  var toggleBtn = document.getElementById('btn-toggle-ai-settings');
  var bodyEl = document.getElementById('ai-settings-body');
  if (!toggleBtn || !bodyEl) return;

  toggleBtn.addEventListener('click', function() {
    var expanded = String(toggleBtn.getAttribute('aria-expanded') || 'false') === 'true';
    var next = !expanded;
    toggleBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
    bodyEl.style.display = next ? 'block' : 'none';
  });
}

function clearRetiredStorage() {
  RETIRED_STORAGE_KEYS.forEach(function(key) {
    try {
      localStorage.removeItem(key);
    } catch (err) {
      // Ignore localStorage failures.
    }
  });
}

function handleClearSavedOpenAiKey() {
  if (!_uid) {
    setReportStatus('Sign in required before clearing saved keys.', true);
    return;
  }

  var provider = getSelectedAiProvider();
  var providerConfig = getAiProviderConfig(provider);

  userRef(_uid).collection('aiProviderKeys').doc(provider).delete().then(function() {
    var keyInput = document.getElementById('ai-api-key-input');
    if (keyInput) keyInput.value = '';
    setReportStatus('Saved ' + providerConfig.label + ' key removed from Firebase.', false);
  }).catch(function(err) {
    setReportStatus((err && err.message) || 'Failed to clear saved ' + providerConfig.label + ' key.', true);
  });
}

function teardownUserSubscriptions() {
  if (_unsubscribeTemplates) {
    _unsubscribeTemplates();
    _unsubscribeTemplates = null;
  }
  if (_unsubscribeTemplateFolders) {
    _unsubscribeTemplateFolders();
    _unsubscribeTemplateFolders = null;
  }
  if (_unsubscribePhraseHandlings) {
    _unsubscribePhraseHandlings();
    _unsubscribePhraseHandlings = null;
  }
  if (_unsubscribePhraseHandlingFolders) {
    _unsubscribePhraseHandlingFolders();
    _unsubscribePhraseHandlingFolders = null;
  }
  _templates = [];
  _templateFolders = [];
  _pendingTemplateSelection = '';
  _draftTemplatePhraseHandlingIds = null;
  _phraseHandlings = [];
  _phraseHandlingFolders = [];
  _pendingPhraseHandlingSelection = '';
}

function normalizePhraseHandlingIds(value) {
  if (!Array.isArray(value)) return [];

  var seen = {};
  return value.map(function(item) {
    return String(item || '').trim();
  }).filter(function(item) {
    if (!item || seen[item]) return false;
    seen[item] = true;
    return true;
  });
}

function getDefaultPhraseHandlingSelectionIds() {
  return _phraseHandlings.map(function(item) {
    return String(item.id || '').trim();
  }).filter(Boolean);
}

function getTemplatePhraseHandlingIds(template) {
  if (!template) return getDefaultPhraseHandlingSelectionIds();
  if (template.hasSelectedPhraseHandlingIds) {
    return normalizePhraseHandlingIds(template.selectedPhraseHandlingIds);
  }
  return getDefaultPhraseHandlingSelectionIds();
}

function setDraftTemplatePhraseHandlingIds(ids) {
  _draftTemplatePhraseHandlingIds = normalizePhraseHandlingIds(ids);
}

function getDraftTemplatePhraseHandlingIds() {
  return normalizePhraseHandlingIds(_draftTemplatePhraseHandlingIds || []);
}

function getSelectedPhraseHandlingIds() {
  var container = document.getElementById('phrase-handling-checklist');
  if (container) {
    return normalizePhraseHandlingIds(Array.prototype.map.call(
      container.querySelectorAll('input.phrase-check:checked'),
      function(cb) { return cb.value; }
    ));
  }

  return getDraftTemplatePhraseHandlingIds();
}

async function persistSelectedPhraseHandlingIdsForCurrentTemplate() {
  if (!_uid) return;

  var selectedTemplate = getSelectedTemplate();
  if (!selectedTemplate || !selectedTemplate.id) return;

  var selectedIds = getSelectedPhraseHandlingIds();
  setDraftTemplatePhraseHandlingIds(selectedIds);

  try {
    await reportTemplatesRef(_uid).doc(selectedTemplate.id).set({
      selectedPhraseHandlingIds: selectedIds,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to save phrase handling selection.', true);
  }
}

function userRef(uid) {
  return appDb.collection('users').doc(uid);
}

function reportTemplatesRef(uid) {
  return userRef(uid).collection('reportTemplates');
}

function templateFoldersRef(uid) {
  return userRef(uid).collection('templateFolders');
}

function phraseHandlingFoldersRef(uid) {
  return userRef(uid).collection('phraseHandlingFolders');
}

function subscribeTemplates() {
  if (!_uid) return;
  if (_unsubscribeTemplates) _unsubscribeTemplates();

  _unsubscribeTemplates = reportTemplatesRef(_uid).onSnapshot(function(snapshot) {
    _templates = snapshot.docs.map(function(doc) {
      var data = doc.data() || {};
      data.id = doc.id;
      data.name = String(data.name || '').trim() || 'Untitled Template';
      data.body = String(data.body || '');
      data.folder = normalizeTemplateFolderName(data.folder);
      data.studyType = String(data.studyType || '').trim();
      data.rulesText = String(data.rulesText || '');
      data.hasSelectedPhraseHandlingIds = Array.isArray(data.selectedPhraseHandlingIds);
      data.selectedPhraseHandlingIds = normalizePhraseHandlingIds(data.selectedPhraseHandlingIds);
      return data;
    });

    renderTemplateFolderOptions();
    renderTemplateOptions();
  }, function(err) {
    console.error('templates subscription error:', err);
    setReportStatus('Failed to load templates: ' + ((err && err.message) || 'Unknown error.'), true);
  });
}

function subscribeTemplateFolders() {
  if (!_uid) return;
  if (_unsubscribeTemplateFolders) _unsubscribeTemplateFolders();

  _unsubscribeTemplateFolders = templateFoldersRef(_uid).onSnapshot(function(snapshot) {
    _templateFolders = snapshot.docs.map(function(doc) {
      var data = doc.data() || {};
      return {
        id: doc.id,
        name: normalizeTemplateFolderName(data.name || doc.id)
      };
    }).filter(function(folder) {
      return !!folder.name;
    }).sort(function(a, b) {
      return a.name.localeCompare(b.name);
    });

    renderTemplateFolderOptions();
    renderTemplateOptions();
  }, function(err) {
    console.error('template folders subscription error:', err);
    setReportStatus('Failed to load template folders: ' + ((err && err.message) || 'Unknown error.'), true);
  });
}

function normalizeTemplateFolderName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function getAllTemplateFolderNames() {
  var seen = {};
  var names = [];

  _templateFolders.forEach(function(folder) {
    var name = normalizeTemplateFolderName(folder && folder.name);
    if (!name) return;
    var key = name.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    names.push(name);
  });

  _templates.forEach(function(template) {
    var name = normalizeTemplateFolderName(template && template.folder);
    if (!name) return;
    var key = name.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    names.push(name);
  });

  return names.sort(function(a, b) {
    return a.localeCompare(b);
  });
}

function renderTemplateFolderOptions() {
  var editorSelect = document.getElementById('template-folder-select');
  var filterSelect = document.getElementById('template-folder-filter-select');
  var folderNames = getAllTemplateFolderNames();

  if (editorSelect) {
    var selectedFolder = normalizeTemplateFolderName(editorSelect.value);
    var editorHtml = '<option value="">No folder</option>';
    folderNames.forEach(function(name) {
      editorHtml += '<option value="' + escapeHtmlAttr(name) + '">' + escapeHtmlText(name) + '</option>';
    });
    editorSelect.innerHTML = editorHtml;
    if (selectedFolder && folderNames.some(function(name) { return name === selectedFolder; })) {
      editorSelect.value = selectedFolder;
    } else {
      editorSelect.value = '';
    }
  }

  if (filterSelect) {
    var selectedFilter = normalizeTemplateFolderName(filterSelect.value);
    var filterHtml = '<option value="">All folders</option>';
    folderNames.forEach(function(name) {
      filterHtml += '<option value="' + escapeHtmlAttr(name) + '">' + escapeHtmlText(name) + '</option>';
    });
    filterSelect.innerHTML = filterHtml;
    if (selectedFilter && folderNames.some(function(name) { return name === selectedFilter; })) {
      filterSelect.value = selectedFilter;
    } else {
      filterSelect.value = '';
    }
  }
}

function getTemplateSortMode() {
  return 'name-asc';
}

function getTemplateFolderFilter() {
  var select = document.getElementById('template-folder-filter-select');
  return normalizeTemplateFolderName(select ? select.value : '');
}

function templateMatchesFolderFilter(template) {
  var filter = getTemplateFolderFilter();
  if (!filter) return true;
  var folder = normalizeTemplateFolderName(template && template.folder);
  return folder === filter;
}

function getTimestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  var asNumber = Number(value);
  return Number.isFinite(asNumber) ? asNumber : 0;
}

function sortTemplates(templates) {
  var mode = getTemplateSortMode();
  return templates.slice().sort(function(a, b) {
    var folderA = normalizeTemplateFolderName(a && a.folder).toLowerCase();
    var folderB = normalizeTemplateFolderName(b && b.folder).toLowerCase();
    var nameA = String((a && a.name) || '').toLowerCase();
    var nameB = String((b && b.name) || '').toLowerCase();

    if (mode === 'name-asc') return nameA.localeCompare(nameB);
    if (mode === 'name-desc') return nameB.localeCompare(nameA);
    if (mode === 'newest') {
      var updatedA = getTimestampMillis(a && a.updatedAt);
      var updatedB = getTimestampMillis(b && b.updatedAt);
      return updatedB - updatedA || nameA.localeCompare(nameB);
    }
    if (mode === 'oldest') {
      var createdA = getTimestampMillis((a && a.createdAt) || (a && a.updatedAt));
      var createdB = getTimestampMillis((b && b.createdAt) || (b && b.updatedAt));
      return createdA - createdB || nameA.localeCompare(nameB);
    }

    return folderA.localeCompare(folderB) || nameA.localeCompare(nameB);
  });
}

function getVisibleTemplates() {
  return sortTemplates(_templates.filter(templateMatchesFolderFilter));
}

function renderTemplateOptions() {
  var select = document.getElementById('report-template-select');
  if (!select) return;

  var selected = String(_pendingTemplateSelection || select.value || '').trim();
  var visibleTemplates = getVisibleTemplates();

  function option(t) {
    return '<option value="' + escapeHtmlAttr(t.id) + '">' + escapeHtmlText(t.name) + '</option>';
  }

  var html = '<option value="">New template</option>';
  visibleTemplates.forEach(function(t) { html += option(t); });

  select.innerHTML = html;
  if (selected && visibleTemplates.some(function(t) { return t.id === selected; })) {
    select.value = selected;
  } else {
    select.value = '';
  }

  _pendingTemplateSelection = String(select.value || '').trim();
  populateTemplateEditorFromSelection();
  renderGenerationTemplateOptions();
}

function renderGenerationTemplateOptions() {
  var genFolderSelect = document.getElementById('gen-folder-select');
  var genTemplateSelect = document.getElementById('gen-template-select');
  if (!genTemplateSelect) return;

  // Populate gen folder dropdown
  if (genFolderSelect) {
    var folderNames = getAllTemplateFolderNames();
    var selectedGenFolder = normalizeTemplateFolderName(genFolderSelect.value);
    var folderHtml = '<option value="">All folders</option>';
    folderNames.forEach(function(name) {
      folderHtml += '<option value="' + escapeHtmlAttr(name) + '">' + escapeHtmlText(name) + '</option>';
    });
    genFolderSelect.innerHTML = folderHtml;
    if (selectedGenFolder && folderNames.some(function(n) { return n === selectedGenFolder; })) {
      genFolderSelect.value = selectedGenFolder;
    } else {
      genFolderSelect.value = '';
    }
  }

  // Filter templates by selected gen folder
  var genFolder = normalizeTemplateFolderName(genFolderSelect ? genFolderSelect.value : '');
  var visibleTemplates = sortTemplates(_templates.filter(function(t) {
    if (!genFolder) return true;
    return normalizeTemplateFolderName(t && t.folder) === genFolder;
  }));

  function option(t) {
    return '<option value="' + escapeHtmlAttr(t.id) + '">' + escapeHtmlText(t.name) + '</option>';
  }

  var selectedId = _pendingTemplateSelection || String(genTemplateSelect.value || '').trim();
  var html = '<option value="">No template</option>';
  visibleTemplates.forEach(function(t) { html += option(t); });
  genTemplateSelect.innerHTML = html;

  if (selectedId && visibleTemplates.some(function(t) { return t.id === selectedId; })) {
    genTemplateSelect.value = selectedId;
  } else {
    genTemplateSelect.value = '';
  }
}

function getSelectedTemplate() {
  var select = document.getElementById('report-template-select');
  var id = select ? String(select.value || '').trim() : '';
  if (!id) {
    id = String(_pendingTemplateSelection || '').trim();
  }
  if (!id) return null;
  return _templates.find(function(t) { return t.id === id; }) || null;
}

function populateTemplateEditorFromSelection() {
  var selected = getSelectedTemplate();
  var bodyEl = document.getElementById('manual-template-input');
  var folderEl = document.getElementById('template-folder-select');

  if (!bodyEl || !folderEl) return;

  if (!selected) {
    bodyEl.value = '';
    folderEl.value = '';
    setDraftTemplatePhraseHandlingIds(getDefaultPhraseHandlingSelectionIds());
    renderPhraseHandlingChecklist();
    applyTemplateContextToGenerationFields(null);
    return;
  }

  bodyEl.value = String(selected.body || '');
  folderEl.value = normalizeTemplateFolderName(selected.folder);
  setDraftTemplatePhraseHandlingIds(getTemplatePhraseHandlingIds(selected));
  renderPhraseHandlingChecklist();
  applyTemplateContextToGenerationFields(selected);
}

function getTemplateEditorState() {
  var bodyEl = document.getElementById('manual-template-input');
  var folderEl = document.getElementById('template-folder-select');
  return {
    body: bodyEl ? String(bodyEl.value || '').trim() : '',
    folder: normalizeTemplateFolderName(folderEl ? folderEl.value : '')
  };
}

async function handleCreateTemplateFolder() {
  if (!_uid) return;

  var editorSelect = document.getElementById('template-folder-select');

  var folderName = normalizeTemplateFolderName(window.prompt('New folder name:') || '');
  if (!folderName) return;

  var existing = getAllTemplateFolderNames().find(function(name) {
    return name.toLowerCase() === folderName.toLowerCase();
  });

  if (existing) {
    renderTemplateFolderOptions();
    if (editorSelect) editorSelect.value = existing;
    setReportStatus('Folder already exists. Using existing folder.', false);
    return;
  }

  try {
    await templateFoldersRef(_uid).add({
      name: folderName,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    showToast('Folder created.');
    setReportStatus('Folder created.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to create folder.', true);
  }
}

function handleAppendTemplateToBody() {
  var selected = getSelectedTemplate();
  if (!selected || !String(selected.body || '').trim()) {
    setReportStatus('Select a template with body text first.', true);
    return;
  }

  var bodyEl = document.getElementById('manual-template-input');
  if (!bodyEl) return;

  var current = String(bodyEl.value || '');
  bodyEl.value = current ? current.trimEnd() + '\n\n' + selected.body : selected.body;
}

async function handleSaveTemplate() {
  if (!_uid) return;

  var state = getTemplateEditorState();
  if (!state.body) {
    setReportStatus('Template body cannot be empty.', true);
    return;
  }

  var selected = getSelectedTemplate();
  var templateId = selected ? String(selected.id || '').trim() : '';
  var name = (selected ? String(selected.name || '') : '') || 'Manual Template';

  var payload = {
    name: name,
    body: state.body,
    folder: state.folder,
    studyType: inferStudyTypeFromTemplate({
      name: name,
      body: state.body,
      studyType: selected ? selected.studyType : ''
    }),
    selectedPhraseHandlingIds: getSelectedPhraseHandlingIds(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    createdAt: selected && selected.createdAt ? selected.createdAt : firebase.firestore.FieldValue.serverTimestamp()
  };

  try {
    if (templateId) {
      await reportTemplatesRef(_uid).doc(templateId).set(payload, { merge: true });
      _pendingTemplateSelection = templateId;
    } else {
      var ref = await reportTemplatesRef(_uid).add(payload);
      _pendingTemplateSelection = ref.id;
    }

    showToast('Template saved.');
    setReportStatus('Template saved.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to save template.', true);
  }
}

async function handleDeleteTemplate() {
  if (!_uid) return;

  var selected = getSelectedTemplate();
  if (!selected) {
    setReportStatus('Select a template to delete.', true);
    return;
  }

  var ok = window.confirm('Delete "' + selected.name + '"? This cannot be undone.');
  if (!ok) return;

  try {
    await reportTemplatesRef(_uid).doc(selected.id).delete();
    _pendingTemplateSelection = '';
    populateTemplateEditorFromSelection();
    showToast('Template deleted.');
    setReportStatus('Template deleted.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to delete template.', true);
  }
}

async function handleMoveTemplateFolder() {
  if (!_uid) return;

  var selected = getSelectedTemplate();
  if (!selected || !selected.id) {
    setReportStatus('Select a template first.', true);
    return;
  }

  var folderEl = document.getElementById('template-folder-select');
  var targetFolder = normalizeTemplateFolderName(folderEl ? folderEl.value : '');

  try {
    await reportTemplatesRef(_uid).doc(selected.id).set({
      folder: targetFolder,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    showToast('Template moved.');
    setReportStatus('Moved to ' + (targetFolder ? '"' + targetFolder + '"' : 'no folder') + '.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to move template.', true);
  }
}

// Opens the API key instructions with the currently selected provider expanded.
function openApiKeyHelp() {
  var dialog = document.getElementById('api-key-help-dialog');
  if (!dialog) return;
  var selected = getSelectedAiProvider();
  Object.keys(AI_PROVIDER_CONFIG).forEach(function(provider) {
    var section = document.getElementById('api-key-help-' + provider);
    if (section) section.open = provider === selected;
  });
  dialog.showModal();
}

function handleNewTemplate() {
  var dialog = document.getElementById('create-template-dialog');
  if (!dialog) return;
  var nameInput = document.getElementById('create-template-name');
  var bodyInput = document.getElementById('create-template-body');
  if (nameInput) nameInput.value = '';
  if (bodyInput) bodyInput.value = '';
  dialog.showModal();
  if (nameInput) nameInput.focus();
}

async function handleCreateTemplateConfirm() {
  if (!_uid) return;

  var nameInput = document.getElementById('create-template-name');
  var bodyInput = document.getElementById('create-template-body');
  var name = nameInput ? String(nameInput.value || '').trim() : '';
  var body = bodyInput ? String(bodyInput.value || '').trim() : '';

  if (!name) {
    if (nameInput) nameInput.focus();
    setReportStatus('Enter a template name.', true);
    return;
  }

  // Default new template to the currently-filtered folder
  var filterEl = document.getElementById('template-folder-filter-select');
  var folder = normalizeTemplateFolderName(filterEl ? filterEl.value : '');

  var payload = {
    name: name,
    body: body,
    folder: folder,
    selectedPhraseHandlingIds: [],
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };

  try {
    var ref = await reportTemplatesRef(_uid).add(payload);
    _pendingTemplateSelection = ref.id;
    var dialog = document.getElementById('create-template-dialog');
    if (dialog) dialog.close();
    showToast('Template created.');
    setReportStatus('Template created.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to create template.', true);
  }
}

async function handleImportTemplateFile(event) {
  if (!_uid) return;

  var input = event && event.target ? event.target : null;
  var file = input && input.files && input.files[0] ? input.files[0] : null;
  if (!file) return;

  var lower = String(file.name || '').toLowerCase();
  var isTxt = lower.endsWith('.txt');
  var isRtf = lower.endsWith('.rtf');

  if (!isTxt && !isRtf) {
    setReportStatus('Only .txt and .rtf files are supported.', true);
    if (input) input.value = '';
    return;
  }

  try {
    var raw = await file.text();
    var body = isRtf ? stripRtfToText(raw) : raw;
    var name = String(file.name || '').replace(/\.[^.]+$/, '') || 'Imported Template';

    var ref = await reportTemplatesRef(_uid).add({
      name: name,
      body: body,
      folder: normalizeTemplateFolderName((document.getElementById('template-folder-select') || {}).value),
      studyType: inferStudyTypeFromTemplate({ name: name, body: body }),
      rulesText: '',
      selectedPhraseHandlingIds: getSelectedPhraseHandlingIds(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    _pendingTemplateSelection = ref.id;
    showToast('Template imported.');
    setReportStatus('Template imported.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to import template.', true);
  } finally {
    if (input) input.value = '';
  }
}

function getReportOutputMode() {
  var select = document.getElementById('report-output-mode');
  var value = select ? String(select.value || '').trim() : '';
  if (
    value === 'impression' ||
    value === 'improve-impression' ||
    value === 'improve-finding' ||
    value === 'differential' ||
    value === 'full-keep-findings'
  ) return value;
  return 'full';
}

function isFullReportMode(mode) {
  var clean = String(mode || '').trim();
  return clean === 'full' || clean === 'full-keep-findings';
}

function isImpressionMode(mode) {
  var clean = String(mode || '').trim();
  return clean === 'impression' || clean === 'improve-impression';
}

function getReportChatModeEnabled() {
  var checkbox = document.getElementById('report-chat-mode-toggle');
  return !!(checkbox && checkbox.checked);
}

function getFindingsImpressionOnlyEnabled() {
  var checkbox = document.getElementById('report-findings-impression-only-toggle');
  return !!(checkbox && checkbox.checked);
}

function getReportStudyType() {
  var input = document.getElementById('report-study-type-input');
  return input ? String(input.value || '').trim() : '';
}

function getReportIndication() {
  var input = document.getElementById('report-indication-input');
  return input ? String(input.value || '').trim() : '';
}

var DATE_TEXT_PATTERN = '(?:\\d{1,2}[\\/\\-]\\d{1,2}[\\/\\-]\\d{2,4}' +
  '|\\d{4}-\\d{1,2}-\\d{1,2}' +
  '|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}' +
  '|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?,?\\s+\\d{2,4})';

var MONTH_NAME_PATTERN = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

var MODALITY_TEXT_PATTERN = '(?:scan|study|exam(?:ination)?|radiograph|film|images?|CTA?|MRI?|MRA|x-?ray|ultrasound|sonogram|mammogram|PET(?:\\/CT)?|angiogram)';

function toPriorReplacer(match, lead) {
  return lead + ' prior';
}

function toTrendPriorReplacer(match, adjective, preposition) {
  return adjective + ' ' + preposition + ' prior';
}

var PHI_SCRUB_PATTERNS = [
  {
    label: 'COMPARISON_DATE',
    regex: new RegExp('\\b((?:as\\s+)?compar(?:ed|ison)\\s+(?:to|with)|relative\\s+to|versus|vs\\.?)\\s+' +
      '(?:the\\s+)?(?:prior\\s+)?(?:' + MODALITY_TEXT_PATTERN + '\\s+)?(?:dated\\s+|from\\s+|of\\s+|on\\s+)?' +
      DATE_TEXT_PATTERN + '\\b', 'gi'),
    replace: toPriorReplacer
  },
  {
    label: 'COMPARISON_DATE',
    regex: new RegExp('\\b((?:as\\s+)?compar(?:ed|ison)\\s+(?:to|with)|relative\\s+to|versus|vs\\.?)\\s+' +
      '(?:the\\s+)?(?:prior\\s+)?' + DATE_TEXT_PATTERN + '(?:\\s+' + MODALITY_TEXT_PATTERN + ')?\\b', 'gi'),
    replace: toPriorReplacer
  },
  {
    label: 'COMPARISON_DATE',
    regex: new RegExp('\\b(unchanged|stable|new|increased|decreased|improved|worsened)\\s+(since|from)\\s+' +
      '(?:the\\s+)?(?:prior\\s+)?(?:' + MODALITY_TEXT_PATTERN + '\\s+)?(?:dated\\s+|of\\s+|on\\s+)?' +
      DATE_TEXT_PATTERN + '\\b', 'gi'),
    replace: toTrendPriorReplacer
  },
  { label: 'NAME', regex: /\b(Patient(?:'s)?[ \t]*Name|Pt\.?[ \t]*Name)[ \t]*([:#])[ \t]*([^\n,;]+(?:,[ \t]*[A-Z][A-Za-z'-]+)?)/gi },
  { label: 'NAME', regex: /\b(Patient|PATIENT|Pt|PT)[ \t]*(:)[ \t]*([A-Z][A-Za-z'-]+(?:,[ \t]*|[ \t]+)[A-Z][A-Za-z'-]*)/g },
  { label: 'NAME', regex: /\b([Pp]atient|[Pp]t\.?)([ \t]+)([A-Z][a-z'-]+[ \t]+(?:[A-Z]\.?[ \t]+)?[A-Z][a-z'-]+)\b/g },
  // Titles are case-sensitive so "MS" (multiple sclerosis) is left alone.
  { label: 'NAME', regex: /\b(?:Mr|Mrs|Ms|Miss|Mx|Dr)\b\.?[ \t]+[A-Z][A-Za-z'-]+(?:[ \t]+[A-Z][a-z'-]+)?/g },
  { label: 'MRN', regex: /\b(MRN|Medical Record Number|Medical Record No\.?|Med(?:ical)?[ \t]*Rec(?:ord)?[ \t]*#)[ \t]*([:#]?)[ \t]*([A-Za-z0-9-]{4,})/gi },
  { label: 'ACCESSION', regex: /\b(Accession(?:[ \t]*Number|[ \t]*No\.?)?|Acc[ \t]*#)[ \t]*([:#]?)[ \t]*([A-Za-z0-9-]{4,})/gi },
  { label: 'DOB', regex: /\b(DOB|Date of Birth)[ \t]*([:]?)[ \t]*([^\n,;]+)/gi },
  // HIPAA Safe Harbor groups every age over 89 as "90 or older".
  { label: 'AGE_OVER_89', regex: /\b(?:9\d|1[0-2]\d)(?=(?:[ \t]*-?[ \t]*(?:years?|yrs?)[ \t-]*old|[ \t]*-?[ \t]*(?:y\/?o)\b|[MF]\b|yo[MF]\b))/gi, replace: function() { return '90+'; } },
  { label: 'AGE_OVER_89', regex: /\b(aged?[ \t]*:?[ \t]*)(?:9\d|1[0-2]\d)\b(?![ \t]*(?:mm|cm|%))/gi, replace: function(match, lead) { return lead + '90+'; } },
  // Runs after the comparison rules above, so it only sees dates they left behind.
  { label: 'DATE', regex: new RegExp('\\b' + DATE_TEXT_PATTERN + '\\b(?![ \\t]*(?:mm|cm)\\b)', 'gi') },
  { label: 'DATE', regex: new RegExp('\\b' + MONTH_NAME_PATTERN + '\\.?[ \\t]+\\d{1,2}(?:st|nd|rd|th)?\\b(?![ \\t]*(?:mm|cm)\\b)', 'g') },
  // Safe Harbor allows a year on its own, so month + year keeps the year.
  { label: 'DATE', regex: new RegExp('\\b' + MONTH_NAME_PATTERN + '\\.?,?[ \\t]+((?:19|20)\\d{2})\\b', 'g'), replace: function(match, year) { return year; } },
  { label: 'DATE', regex: /\b(?:0?[1-9]|1[0-2])\/((?:19|20)\d{2})\b/g, replace: function(match, year) { return year; } },
  { label: 'SSN', regex: /\b\d{3}-\d{2}-\d{4}\b/g },
  { label: 'PHONE', regex: /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g },
  { label: 'EMAIL', regex: /\b[\w.+-]+@[\w-]+\.[A-Za-z]{2,}\b/g },
  { label: 'ADDRESS', regex: /\b\d{1,6}[ \t]+[A-Za-z0-9.,#-]+(?:[ \t]+[A-Za-z0-9.,#-]+){0,4}[ \t]+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Circle|Cir)\.?\b/gi }
];

// Best-effort removal of patient-identifying text and dates before anything leaves
// the browser for a third-party LLM API. Pattern matching cannot catch every
// identifier (e.g. a bare name with no title or label), so the on-page warning stays.
function scrubPhi(text) {
  var input = String(text || '');
  var counts = {};

  if (!input) {
    return { text: input, redactions: [] };
  }

  PHI_SCRUB_PATTERNS.forEach(function(pattern) {
    input = input.replace(pattern.regex, function() {
      var args = Array.prototype.slice.call(arguments, 0, -2);
      counts[pattern.label] = (counts[pattern.label] || 0) + 1;

      if (pattern.replace) {
        return pattern.replace.apply(null, args);
      }

      var groups = args.slice(1);
      if (groups.length >= 3) {
        return String(groups[0] || '') + String(groups[1] || '') + ' [REDACTED-' + pattern.label + ']';
      }
      return '[REDACTED-' + pattern.label + ']';
    });
  });

  var redactions = Object.keys(counts).map(function(label) {
    return { type: label, count: counts[label] };
  });

  return { text: input, redactions: redactions };
}

// Scrubs every string in an object of user-entered fields and combines the counts.
function scrubPhiFields(fields) {
  var values = {};
  var counts = {};
  Object.keys(fields).forEach(function(name) {
    var scrubbed = scrubPhi(fields[name]);
    values[name] = scrubbed.text.trim();
    scrubbed.redactions.forEach(function(r) {
      counts[r.type] = (counts[r.type] || 0) + r.count;
    });
  });
  return {
    values: values,
    redactions: Object.keys(counts).map(function(type) {
      return { type: type, count: counts[type] };
    })
  };
}

function notifyIfPhiScrubbed(redactions) {
  if (!redactions || !redactions.length) return;

  var summary = redactions.map(function(r) {
    return r.type + ' x' + r.count;
  }).join(', ');

  showToast('Removed possible patient-identifying data before sending to AI: ' + summary);
}

async function handleGenerateReport() {
  if (!_uid) return;

  var findingsEl = document.getElementById('report-findings-input');
  var outputEl = document.getElementById('report-output');

  if (!findingsEl || !outputEl) return;

  var selectedTemplate = getSelectedTemplate();
  var templateState = getTemplateEditorState();
  var outputMode = getReportOutputMode();
  var chatModeEnabled = getReportChatModeEnabled();

  // Everything the user typed or saved goes through the scrubber; below this
  // point only the scrubbed values may be used.
  var scrub = scrubPhiFields({
    findings: findingsEl.value,
    studyType: getReportStudyType(),
    indication: getReportIndication(),
    templateText: templateState.body || (selectedTemplate ? selectedTemplate.body : ''),
    phraseHandlingText: getActivePhraseHandlingText()
  });
  notifyIfPhiScrubbed(scrub.redactions);
  var findings = scrub.values.findings;
  var studyType = scrub.values.studyType;
  var indication = scrub.values.indication;
  var templateText = scrub.values.templateText;
  var phraseHandlingText = scrub.values.phraseHandlingText;
  var reviewSources = [findings, indication, studyType];

  if (!findings && !isFullReportMode(outputMode)) {
    setReportStatus('Enter findings input for this generation mode.', true);
    return;
  }

  setReportStatus('Generating report...', false);

  try {
    if (!String(templateText || '').trim() && isFullReportMode(outputMode)) {
      setReportStatus('No template provided. Generating comprehensive template...', false);
      templateText = await generateComprehensiveTemplateWithAi({
        provider: getSelectedAiProvider(),
        model: getSelectedAiModel(),
        findings: findings,
        studyType: studyType,
        indication: indication,
        phraseHandlingText: phraseHandlingText
      });
      setReportStatus('Comprehensive template generated. Building report draft...', false);
    }

    var response = await generateWithBrowserAiProvider({
      provider: getSelectedAiProvider(),
      model: getSelectedAiModel(),
      outputMode: outputMode,
      chatModeEnabled: chatModeEnabled,
      findings: findings,
      studyType: studyType,
      indication: indication,
      templateText: templateText,
      phraseHandlingText: phraseHandlingText
    });

    var data = response && response.data ? response.data : {};
    setReportOutputAndRecord(requireReportText(formatReportOutputFromData(data, outputMode, templateText)), reviewSources, outputMode);

    if (chatModeEnabled) {
      var initialQuestions = normalizeFollowUpQuestions(data && data.followUpQuestions);
      if (initialQuestions.length) {
        setReportStatus('CHAT mode: asking follow-up questions...', false);
        var answers = collectFollowUpAnswers(initialQuestions);
        answers = answers.map(function(item) {
          var scrubbedAnswer = scrubPhi(item.answer);
          notifyIfPhiScrubbed(scrubbedAnswer.redactions);
          return { question: item.question, answer: scrubbedAnswer.text };
        });
        if (answers.length) {
          setReportStatus('CHAT mode: refining report with your answers...', false);
          var refinement = await generateWithBrowserAiProvider({
            provider: getSelectedAiProvider(),
            model: getSelectedAiModel(),
            promptOverride: buildChatRefinementPrompt({
              findings: findings,
              outputMode: outputMode,
              studyType: studyType,
              indication: indication,
              templateText: templateText,
              phraseHandlingText: phraseHandlingText,
              initialDraft: data,
              followUpAnswers: answers
            })
          });
          var refinementData = refinement && refinement.data ? refinement.data : {};
          setReportOutputAndRecord(requireReportText(formatReportOutputFromData(refinementData, outputMode, templateText)), reviewSources.concat(answers.map(function(item) { return item.answer; })), outputMode);
          setReportStatus('CHAT mode: draft refined with follow-up answers.', false);
          showToast('CHAT refinement complete.');
          loadDraftSupport();
          return;
        }
      }
    }

    setReportStatus('Draft generated.', false);
    showToast('Report draft generated.');
    loadDraftSupport();
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to generate report.', true);
  }
}

// Stops a blank draft from being shown as a successful one.
function requireReportText(text) {
  if (!String(text || '').trim()) {
    throw new Error('The AI response did not contain a report. Please try again.');
  }
  return text;
}

// Keeps an in-session history of generated drafts so the user can step back
// through earlier outputs. Edits made in the textarea are preserved per entry.
function saveCurrentReportHistoryEdits() {
  var outputEl = document.getElementById('report-output');
  if (!outputEl || _reportHistoryIndex < 0 || _reportHistoryIndex >= _reportHistory.length) return;
  _reportHistory[_reportHistoryIndex].text = outputEl.value;
}

// reviewSources: the user's own text for this draft. Anything in the draft that it
// does not support is highlighted for review.
function setReportOutputAndRecord(text, reviewSources, mode) {
  var outputEl = document.getElementById('report-output');
  if (!outputEl) return;

  saveCurrentReportHistoryEdits();
  _reportHistory.push({
    text: String(text || ''),
    review: DraftReview.analyze(text, reviewSources),
    mode: mode,
    sources: reviewSources,
    support: null
  });
  _reportHistoryIndex = _reportHistory.length - 1;
  outputEl.value = _reportHistory[_reportHistoryIndex].text;
  updateReportHistoryNav();
  renderDraftReview();
}

function navigateReportHistory(index) {
  var outputEl = document.getElementById('report-output');
  if (!outputEl || index < 0 || index >= _reportHistory.length || index === _reportHistoryIndex) return;

  saveCurrentReportHistoryEdits();
  _reportHistoryIndex = index;
  outputEl.value = _reportHistory[index].text;
  updateReportHistoryNav();
  renderDraftReview();
}

// A textarea cannot color parts of its text, so its own text is transparent and a
// layer behind it draws the same text with colors, at the same size and scroll position.
// Any code that sets the textarea's value must call renderDraftReview().
function initDraftReview() {
  var outputEl = document.getElementById('report-output');
  if (!outputEl) return;

  outputEl.addEventListener('input', renderDraftReview);
  outputEl.addEventListener('scroll', syncDraftReviewLayer);
  // Covers text the browser restores after a reload or Back.
  window.addEventListener('pageshow', renderDraftReview);
  if (window.ResizeObserver) new ResizeObserver(syncDraftReviewLayer).observe(outputEl);
}

function syncDraftReviewLayer() {
  var outputEl = document.getElementById('report-output');
  var layer = document.getElementById('report-output-marks');
  if (!outputEl || !layer) return;

  // clientWidth leaves out the scrollbar, so lines wrap at the same place in both.
  layer.style.width = outputEl.clientWidth + 'px';
  layer.style.height = outputEl.clientHeight + 'px';
  layer.scrollTop = outputEl.scrollTop;
}

// Escapes text for the marks layer and wraps laterality words. R and L are matched
// only as capitals standing alone, so "L5" and "L-spine" are left out.
function highlightSides(text) {
  var pattern = /\b(?:(?:[Rr]ight|[Ll]eft|RIGHT|LEFT|[Bb]ilateral(?:ly)?|BILATERAL(?:LY)?|[Uu]nilateral(?:ly)?|[Ii]psilateral|[Cc]ontralateral|[Bb]oth)|[Rr]t|[Ll]t|RT|LT|R[UML]L|L[UL]L|[RL][UL]Q|[RL](?![\/.-]))\b/g;
  var html = '';
  var at = 0;
  text.replace(pattern, function(word, offset) {
    html += escapeHtmlText(text.slice(at, offset)) + '<span class="review-side">' + escapeHtmlText(word) + '</span>';
    at = offset + word.length;
    return word;
  });
  return html + escapeHtmlText(text.slice(at));
}

function renderDraftReview() {
  var outputEl = document.getElementById('report-output');
  var layer = document.getElementById('report-output-marks');
  var summary = document.getElementById('report-review-summary');
  if (!outputEl || !layer) return;

  var text = outputEl.value;
  var entry = _reportHistory[_reportHistoryIndex];
  var marks = entry ? DraftReview.locate(text, entry.review) : [];
  var counts = { added: 0, altered: 0 };
  var html = '';
  var at = 0;

  marks.forEach(function(mark) {
    counts[mark.kind] += 1;
    html += highlightSides(text.slice(at, mark.start)) +
      '<mark class="review-' + mark.kind + '">' + highlightSides(text.slice(mark.start, mark.end)) + '</mark>';
    at = mark.end;
  });
  // The trailing newline keeps the last line's height when the text ends in a line break.
  layer.innerHTML = html + highlightSides(text.slice(at)) + '\n';

  if (summary) {
    summary.textContent = entry && text.trim()
      ? counts.added + ' red and ' + counts.altered + ' yellow passages to review.'
      : '';
  }
  syncDraftReviewLayer();
  renderDraftSupport();
}

function initDraftSupport() {
  var button = document.getElementById('btn-check-support');
  var list = document.getElementById('support-guidelines');
  if (button) button.addEventListener('click', loadDraftSupport);
  if (list) {
    list.innerHTML = DraftSupport.GUIDELINES.map(function(g) {
      return '<li>' + guidelineLinkHtml(g) + '</li>';
    }).join('');
  }
  renderDraftSupport();
}

// Runs as its own request after the draft, so a failure here never costs the user the draft.
// The result belongs to the draft it was requested for, even if the user has moved to another.
async function loadDraftSupport() {
  var outputEl = document.getElementById('report-output');
  var entry = _reportHistory[_reportHistoryIndex];
  if (!outputEl || !entry || !DraftSupport.supportsMode(entry.mode)) return;
  if (entry.support && entry.support.state === 'loading') return;

  var original = DraftSupport.statementsOf(outputEl.value, entry.mode);
  if (!original.length) {
    renderDraftSupport();
    return;
  }

  // The draft may have been edited since it was generated, so it is scrubbed again.
  var redactions = [];
  function scrub(text) {
    var result = scrubPhi(text);
    redactions = redactions.concat(result.redactions);
    return result.text.trim();
  }
  var statements = original.map(scrub);
  var sources = entry.sources.map(scrub).filter(Boolean);
  notifyIfPhiScrubbed(redactions);

  var support = { state: 'loading', key: original.join('\n'), items: [], message: '' };
  entry.support = support;
  renderDraftSupport();

  try {
    var response = await generateWithBrowserAiProvider({
      provider: getSelectedAiProvider(),
      model: getSelectedAiModel(),
      promptOverride: DraftSupport.buildPrompt({ statements: statements, sources: sources })
    });
    var items = DraftSupport.resolve(response && response.data, statements, sources);
    if (!items) throw new Error('The AI response could not be read.');
    support.items = items;
    support.state = 'ready';
  } catch (err) {
    support.state = 'error';
    support.message = (err && err.message) || 'The request failed.';
  }
  renderDraftSupport();
}

function guidelineLinkHtml(g) {
  return '<a href="' + escapeHtmlAttr(g.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtmlText(g.name) + '</a> (' + escapeHtmlText(g.edition) + ')';
}

function supportItemHtml(item) {
  function row(label, html) {
    return '<dt>' + label + '</dt><dd>' + html + '</dd>';
  }
  var html = '<li class="support-item"><p class="support-statement">' + escapeHtmlText(item.statement) + '</p>';
  if (!item.returned) {
    return html + '<p class="support-warning">The AI model returned no support for this line. Check it yourself.</p></li>';
  }

  html += '<dl>';
  html += row('Your findings', item.findings.length
    ? item.findings.map(function(f) {
      return '<p>&ldquo;' + escapeHtmlText(f.text) + '&rdquo;' +
        (f.verified ? '' : ' <span class="support-warning">Not found in what you entered.</span>') + '</p>';
    }).join('')
    : '<span class="support-warning">Nothing you entered was matched to this line.</span>');
  if (item.reasoning) html += row('Reasoning', escapeHtmlText(item.reasoning));
  html += row('Guideline', item.guidelines.length
    ? item.guidelines.map(function(g) {
      return '<p>' + guidelineLinkHtml(g) + '<br><span class="muted">' + escapeHtmlText(g.scope) + '</span>' +
        (g.note ? ' <span class="support-warning">' + escapeHtmlText(g.note) + '</span>' : '') + '</p>';
    }).join('') + (item.guidelineFit ? '<p>' + escapeHtmlText(item.guidelineFit) + '</p>' : '')
    : 'None matched. Any diagnosis or recommendation here comes from the AI model&#039;s general knowledge.');
  if (item.missing.length) html += row('Not provided', escapeHtmlText(item.missing.join('; ')));
  return html + '</dl></li>';
}

function renderDraftSupport() {
  var outputEl = document.getElementById('report-output');
  var list = document.getElementById('support-list');
  var status = document.getElementById('support-status');
  var button = document.getElementById('btn-check-support');
  if (!outputEl || !list || !status || !button) return;

  var entry = _reportHistory[_reportHistoryIndex];
  var support = entry && entry.support;
  var state = support ? support.state : '';
  var statements = entry ? DraftSupport.statementsOf(outputEl.value, entry.mode) : [];
  var message = '';
  if (!entry) {
    message = 'Generate a draft to see what supports each impression or differential line.';
  } else if (!DraftSupport.supportsMode(entry.mode)) {
    message = 'Improve Finding only rewords your text, so there is no diagnosis or recommendation to support.';
  } else if (!statements.length) {
    message = 'This draft has no impression to check.';
  } else if (state === 'loading') {
    message = 'Finding support for each line...';
  } else if (state === 'error') {
    message = 'Could not load support: ' + support.message;
  } else if (state === 'ready') {
    message = support.key === statements.join('\n') ? '' : 'The draft has changed since this was checked.';
  } else {
    message = 'This draft has not been checked.';
  }

  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle('support-warning', state === 'error' || (state === 'ready' && !!message));
  button.disabled = !statements.length || !DraftSupport.supportsMode(entry.mode) || state === 'loading';
  button.textContent = state === 'ready' || state === 'error' ? 'Check again' : 'Check support';

  // Rebuilt only when the content changes, so typing in the draft stays fast.
  var html = state === 'ready' ? support.items.map(supportItemHtml).join('') : '';
  if (list._html !== html) {
    list._html = html;
    list.innerHTML = html;
  }
}

function updateReportHistoryNav() {
  var prevBtn = document.getElementById('btn-report-history-prev');
  var nextBtn = document.getElementById('btn-report-history-next');
  var latestBtn = document.getElementById('btn-report-history-latest');
  var label = document.getElementById('report-history-label');
  var total = _reportHistory.length;
  var isLatest = _reportHistoryIndex === total - 1;

  if (prevBtn) prevBtn.disabled = _reportHistoryIndex <= 0;
  if (nextBtn) nextBtn.disabled = _reportHistoryIndex < 0 || isLatest;
  if (latestBtn) latestBtn.style.display = total > 1 && !isLatest ? '' : 'none';
  if (label) label.textContent = total ? (_reportHistoryIndex + 1) + ' / ' + total : '';
}

function handleCopyReportOutput() {
  var outputEl = document.getElementById('report-output');
  if (!outputEl) return;

  var text = String(outputEl.value || '').trim();
  if (!text) {
    setReportStatus('No report text to copy.', true);
    return;
  }

  if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function() {
      showToast('Report copied.');
      setReportStatus('Report copied to clipboard.', false);
    }).catch(function() {
      setReportStatus('Failed to copy report.', true);
    });
    return;
  }

  outputEl.focus();
  outputEl.select();
  try {
    document.execCommand('copy');
    showToast('Report copied.');
    setReportStatus('Report copied to clipboard.', false);
  } catch (err) {
    setReportStatus('Failed to copy report.', true);
  }
}

function dedupeSectionKeys(keys) {
  var seen = {};
  var result = [];

  (keys || []).forEach(function(key) {
    var raw = String(key || '').trim();
    if (!raw) return;

    var canonical = raw.toLowerCase();
    if (seen[canonical]) return;
    seen[canonical] = true;
    result.push(raw);
  });

  return result;
}

function parseReportSectionsFromText(text) {
  var lines = String(text || '').split(/\r?\n/);
  var sections = {};
  var currentKey = '';

  lines.forEach(function(line) {
    var match = String(line || '').match(/^\s*([A-Za-z][A-Za-z0-9\s\/()&+\-]{0,60})\s*:\s*(.*)$/);
    if (match && match[1]) {
      currentKey = String(match[1] || '').trim();
      sections[currentKey] = String(match[2] || '').trim();
      return;
    }

    if (!currentKey) return;
    if (String(sections[currentKey] || '').trim()) {
      sections[currentKey] += '\n' + String(line || '').trim();
    } else {
      sections[currentKey] = String(line || '').trim();
    }
  });

  return sections;
}

function filterReportSections(sections, findingsImpressionOnly) {
  var input = sections && typeof sections === 'object' ? sections : {};
  var orderedKeys = dedupeSectionKeys(Object.keys(input));
  var result = {};

  orderedKeys.forEach(function(key) {
    var canonical = String(key || '').trim().toLowerCase();
    var value = input[key];

    if (!canonical) return;
    if (canonical === 'other' && !String(value || '').trim()) return;
    if (findingsImpressionOnly && canonical !== 'findings' && canonical !== 'impression') return;

    result[key] = value;
  });

  return result;
}

function collapseSectionsToFindingsAndImpression(sections, templateText) {
  var input = sections && typeof sections === 'object' ? sections : {};
  var orderedKeys = dedupeSectionKeys(Object.keys(input));
  var findingsParts = [];
  var impression = '';
  var templateStyles = extractTemplateSectionStyles(templateText);
  var styleByCanonical = {};

  templateStyles.forEach(function(style) {
    if (!style || !style.canonicalKey || styleByCanonical[style.canonicalKey]) return;
    styleByCanonical[style.canonicalKey] = style;
  });

  function isNonFindingsSection(canonical) {
    if (!canonical) return false;
    return /^(exam|comparison|technique|contrast|history|clinical history|clinical indication|indication|reason for exam|reason for study|protocol)$/.test(canonical);
  }

  orderedKeys.forEach(function(key) {
    var canonical = String(key || '').trim().toLowerCase();
    var value = input[key];
    var narrative = String(value || '').trim();

    if (!canonical) return;
    if (canonical === 'other' && !String(value || '').trim()) return;
    if (canonical === 'impression') {
      if (!impression) impression = narrative;
      return;
    }
    if (isNonFindingsSection(canonical)) return;

    if (canonical === 'findings') {
      if (narrative) findingsParts.push(narrative);
      return;
    }

    // An empty section keeps its heading so the gap is visible to the radiologist.
    var style = styleByCanonical[canonical] || {
      label: key,
      separator: ':',
      indent: '',
      inline: false
    };
    findingsParts.push(renderSectionWithStyle(style, narrative));
  });

  var result = {};
  if (findingsParts.length) result.Findings = findingsParts.join('\n\n').trim();
  if (impression) result.Impression = impression;
  return result;
}

function formatDifferentialDiagnosis(value) {
  if (Array.isArray(value)) {
    return value
      .map(function(item) { return String(item || '').trim().replace(/^\d+[.)]\s*/, ''); })
      .filter(Boolean)
      .map(function(item, i) { return (i + 1) + '. ' + item; })
      .join('\n');
  }
  return String(value || '').trim();
}

function formatReportOutputFromData(data, outputMode, templateText) {
  var mode = String(outputMode || 'full').trim();
  var payload = data && typeof data === 'object' ? data : {};

  if (isImpressionMode(mode)) {
    var impression = String(payload.impression || '').trim();
    if (!impression && payload.sections && typeof payload.sections === 'object') {
      impression = String(payload.sections.Impression || payload.sections.impression || '').trim();
    }
    return impression || String(payload.text || '').trim();
  }

  if (mode === 'differential') {
    var differential = formatDifferentialDiagnosis(payload.differentialDiagnosis);
    return differential || String(payload.text || '').trim();
  }

  if (mode === 'improve-finding') {
    var improved = String(payload.improvedFinding || payload.finding || '').trim();
    return improved || String(payload.text || '').trim();
  }

  var sections = payload && payload.sections && typeof payload.sections === 'object' ? payload.sections : {};
  if (getFindingsImpressionOnlyEnabled()) {
    sections = collapseSectionsToFindingsAndImpression(sections, templateText);
  } else {
    sections = filterReportSections(sections, false);
  }
  var ordered = dedupeSectionKeys(Object.keys(sections || {}));
  if (!ordered.length) {
    return String(payload.text || '').trim();
  }

  var templateFormatted = formatSectionsUsingTemplateLayout(sections, templateText);
  if (templateFormatted) return templateFormatted;

  return ordered.map(function(key) {
    return String(key) + ':\n' + String(sections[key] || '').trim();
  }).join('\n\n');
}

function formatSectionsUsingTemplateLayout(sections, templateText) {
  var templateStyles = extractTemplateSectionStyles(templateText);
  if (!templateStyles.length) return '';

  var orderedKeys = dedupeSectionKeys(Object.keys(sections || {}));
  var canonicalToActual = {};
  orderedKeys.forEach(function(key) {
    var canonical = String(key || '').trim().toLowerCase();
    if (!canonical || canonicalToActual[canonical]) return;
    canonicalToActual[canonical] = key;
  });

  var rendered = [];
  var renderedKeys = [];
  var used = {};

  templateStyles.forEach(function(style) {
    var actualKey = canonicalToActual[style.canonicalKey];
    if (!actualKey || used[actualKey]) return;
    used[actualKey] = true;
    renderedKeys.push(style.canonicalKey);
    rendered.push(renderSectionWithStyle(style, String(sections[actualKey] || '').trim()));
  });

  orderedKeys.forEach(function(key) {
    if (used[key]) return;
    renderedKeys.push(String(key).trim().toLowerCase());
    rendered.push(String(key) + ':\n' + String(sections[key] || '').trim());
  });

  // A template may list Impression but no Findings heading; Impression still follows Findings.
  var findingsAt = renderedKeys.indexOf('findings');
  var impressionAt = renderedKeys.indexOf('impression');
  if (impressionAt !== -1 && findingsAt > impressionAt) {
    rendered.splice(findingsAt, 0, rendered.splice(impressionAt, 1)[0]);
  }

  return rendered.filter(Boolean).join('\n\n').trim();
}

function extractTemplateSectionStyles(templateText) {
  var lines = String(templateText || '').split(/\r?\n/);
  var seen = {};
  var styles = [];

  lines.forEach(function(line) {
    var match = String(line || '').match(/^(\s*)([A-Za-z][A-Za-z0-9\s\/()&+\-]{0,60})(\s*:\s*)(.*)$/);
    if (!match || !match[2]) return;

    var label = String(match[2] || '').trim();
    var canonical = label.toLowerCase();
    if (!canonical || seen[canonical]) return;
    seen[canonical] = true;

    styles.push({
      canonicalKey: canonical,
      indent: String(match[1] || ''),
      label: label,
      separator: String(match[3] || ':'),
      inline: String(match[4] || '').trim().length > 0
    });
  });

  return styles;
}

function renderSectionWithStyle(style, narrative) {
  var text = String(narrative || '').trim();
  var header = String(style.indent || '') + String(style.label || '') + String(style.separator || ':');
  if (!text) return header;

  if (style.inline) {
    var parts = text.split(/\r?\n/);
    var first = String(parts.shift() || '').trim();
    if (!parts.length) return header + first;
    return header + first + '\n' + parts.join('\n');
  }

  return header + '\n' + text;
}

function normalizeFollowUpQuestions(questions) {
  if (!Array.isArray(questions)) return [];

  var result = [];
  var seen = {};
  questions.forEach(function(item) {
    var question = '';
    if (typeof item === 'string') {
      question = String(item || '').trim();
    } else if (item && typeof item === 'object') {
      question = String(item.question || item.prompt || '').trim();
    }

    if (!question) return;
    var key = question.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;

    result.push({
      question: question,
      rationale: item && typeof item === 'object' ? String(item.rationale || '').trim() : ''
    });
  });

  return result.slice(0, 4);
}

function collectFollowUpAnswers(questions) {
  var responses = [];
  (questions || []).forEach(function(item, idx) {
    var promptText = 'AI follow-up question ' + (idx + 1) + ':\n' + item.question + '\n\n';
    if (item.rationale) {
      promptText += 'Why this matters: ' + item.rationale + '\n\n';
    }
    promptText += 'Optional: enter an answer, or leave blank/cancel to skip.';

    var answer = window.prompt(promptText, '');
    if (answer === null) return;
    var trimmed = String(answer || '').trim();
    if (!trimmed) return;

    responses.push({
      question: item.question,
      answer: trimmed
    });
  });
  return responses;
}

function getImpressionStyleRules() {
  return [
    'Impression style: be as concise as reasonably possible while still capturing every pertinent, actionable finding - no filler, throat-clearing, or restated finding language.',
    'Structure as a numbered list (1., 2., 3.), ordered by clinical urgency/impact, with exactly one line per distinct clinical issue; combine related or overlapping findings into a single line instead of listing them separately.',
    'Each line: a brief summary of the underlying finding (not the full finding text), then the single most likely diagnosis, or a short focused differential (2-3 possibilities max) only when genuinely uncertain, then a recommendation only when clinically indicated (e.g. follow-up imaging interval, correlation, referral).',
    'Omit the differential clause or the recommendation clause entirely when it adds no clinical value - never pad a line to force a fixed structure.',
    'Exclude normal, incidental, or already-expected findings from the Impression unless they materially affect management or the leading differential.'
  ];
}

function getDifferentialDiagnosisRules() {
  return [
    'Generate a differential diagnosis from the findings, ordered from most to least likely.',
    'Each entry: the diagnosis, then a brief imaging-based rationale citing the supporting or discriminating features from the findings (e.g. "Hepatic hemangioma - peripheral nodular discontinuous enhancement with centripetal fill-in").',
    'Focus on the dominant or most clinically significant abnormality; when there are several unrelated significant abnormalities, prefix each entry with the finding it addresses.',
    'Include 3-5 entries when the findings support a differential; include fewer when the imaging appearance is near-pathognomonic.',
    'Use studyType and indication to weight likelihood. Do not invent findings to support a diagnosis.',
    'When it would materially narrow the differential, end the relevant entry with the single most useful next step (e.g. dedicated MRI, prior comparison, specific lab).'
  ];
}

function getLimitationRule() {
  return 'If the input says a structure was not visualized, not evaluated, or limited, keep that statement and every other finding given for that structure. ' +
    'Do not add normal or negative statements about that structure, and do not use default text that contradicts the limitation.';
}

function buildChatRefinementPrompt(payload) {
  var system = [
    'You are a subspecialty-experienced radiologist refining a report draft using user-provided clarifications.',
    'Return valid JSON only. Do not return markdown fences or prose outside JSON.',
    'Do not invent findings that are not in the original input or follow-up answers.',
    getLimitationRule(),
    'When the input says nothing about a section, use concise anatomy-appropriate pertinent negatives.',
    'Apply phraseHandlingRules exactly when they are provided.'
  ].join('\n');

  var outputMode = String(payload.outputMode || 'full').trim();
  if (isImpressionMode(outputMode)) {
    system += '\n' + getImpressionStyleRules().join('\n');
    system += '\nPrioritize highest-risk and management-changing abnormalities first, and avoid hedging when a leading diagnosis is supported.';
    system += '\nOutput shape must be exactly: {"impression":"..."}.';
    system += '\nReturn only an updated impression based on the initial draft and follow-up clarifications.';
  } else if (outputMode === 'differential') {
    system += '\n' + getDifferentialDiagnosisRules().join('\n');
    system += '\nOutput shape must be exactly: {"differentialDiagnosis":["...","..."]}.';
    system += '\nReturn only an updated differential based on the initial draft and follow-up clarifications.';
  } else if (outputMode === 'improve-finding') {
    system += '\nTreat the original finding as rough intern-level wording and rewrite it as an expert subspecialty radiologist would present it.';
    system += '\nDo a substantive rewrite that upgrades terminology, structure, and precision while preserving all clinically relevant meaning, anatomy, laterality, and severity.';
    system += '\nAvoid timid or generic phrasing; use polished radiology language that sounds authoritative, efficient, and clinically appropriate.';
    system += '\nOutput shape must be exactly: {"improvedFinding":"..."}.';
    system += '\nReturn only an updated improved finding based on the initial draft and follow-up clarifications.';
  } else {
    system += '\n' + getImpressionStyleRules().join('\n');
    system += '\nOutput shape must be exactly: {"sections":{"FIELD_NAME":"...","FIELD_NAME":"...","Other":"...","Impression":"..."}}.';
  }

  var user = {
    outputMode: outputMode,
    studyType: payload.studyType || '',
    indication: payload.indication || '',
    findingsInput: payload.findings || '',
    templateText: payload.templateText || '',
    templateFields: extractTemplateFieldNames(payload.templateText || ''),
    templateSectionDefaults: extractTemplateSectionDefaults(payload.templateText || ''),
    phraseHandlingRules: payload.phraseHandlingText || '',
    initialDraft: payload.initialDraft || {},
    followUpClarifications: payload.followUpAnswers || []
  };

  return {
    system: system,
    user: JSON.stringify(user)
  };
}

function buildComprehensiveTemplatePrompt(payload) {
  var system = [
    'You are a subspecialty-experienced radiologist creating a structured report template.',
    'Return valid JSON only. Do not return markdown fences or prose outside JSON.',
    'Output shape must be exactly: {"templateText":"..."}.',
    'Generate a comprehensive template with all anatomically associated section headers relevant to the study context.',
    'Each section should include concise default pertinent negative language where appropriate.',
    'Do not use placeholders such as "Not specifically described" or "Not evaluated" in template defaults.',
    'Include an Impression section at the end.',
    'Format templateText as plain report template text with section labels ending in a colon.'
  ].join('\n');

  var user = {
    studyType: payload.studyType || '',
    indication: payload.indication || '',
    findingsInput: payload.findings || '',
    phraseHandlingRules: payload.phraseHandlingText || ''
  };

  return {
    system: system,
    user: JSON.stringify(user)
  };
}

async function generateComprehensiveTemplateWithAi(payload) {
  var response = await generateWithBrowserAiProvider({
    provider: payload.provider,
    model: payload.model,
    promptOverride: buildComprehensiveTemplatePrompt(payload)
  });

  var data = response && response.data ? response.data : {};
  var templateText = String(data.templateText || data.text || '').trim();
  if (!templateText) {
    throw new Error('AI could not generate a comprehensive template. Please try again.');
  }

  return templateText;
}

function getAiProviderConfig(provider) {
  return AI_PROVIDER_CONFIG[String(provider || '').trim()] || AI_PROVIDER_CONFIG.openai;
}

function getAiApiStorageKey(provider) {
  return 'reportGenerator.aiApiKey.' + String(provider || 'openai').trim();
}

function loadSavedAiKey(provider, keyInput, rememberCheckbox) {
  var saved = '';
  try {
    saved = String(localStorage.getItem(getAiApiStorageKey(provider)) || '').trim();
  } catch (err) {
    saved = '';
  }

  if (keyInput) keyInput.value = saved;
  if (rememberCheckbox) rememberCheckbox.checked = !!saved;
}

function applyAiProviderUi(provider, keyInput, rememberCheckbox, keyLabel) {
  var providerConfig = getAiProviderConfig(provider);
  if (keyInput) keyInput.placeholder = providerConfig.placeholder || '';
  if (keyLabel) keyLabel.textContent = providerConfig.keyLabel || 'AI API key';
  if (rememberCheckbox) rememberCheckbox.setAttribute('aria-label', 'Remember ' + providerConfig.label + ' key on this device');
}

function renderAiModelOptions(provider, modelSelect) {
  if (!modelSelect) return;

  var providerConfig = getAiProviderConfig(provider);
  var current = String(modelSelect.value || '').trim();
  var html = '';

  providerConfig.models.forEach(function(option) {
    html += '<option value="' + escapeHtmlAttr(option.value) + '">' + escapeHtmlText(option.label) + '</option>';
  });

  modelSelect.innerHTML = html;

  function isAvailable(value) {
    return providerConfig.models.some(function(option) {
      return option.value === value;
    });
  }

  var savedModel = String(loadAiSelection().models[provider] || '').trim();
  if (isAvailable(savedModel)) {
    modelSelect.value = savedModel;
  } else if (isAvailable(current)) {
    modelSelect.value = current;
  } else {
    modelSelect.value = providerConfig.defaultModel;
  }
}

function persistAiKey(provider, value) {
  var clean = String(value || '').trim();
  try {
    if (!clean) {
      localStorage.removeItem(getAiApiStorageKey(provider));
      return;
    }
    localStorage.setItem(getAiApiStorageKey(provider), clean);
  } catch (err) {
    // Ignore storage failures (private mode / quota).
  }
}

function clearPersistedAiKey(provider) {
  try {
    localStorage.removeItem(getAiApiStorageKey(provider));
  } catch (err) {
    // Ignore storage failures (private mode / quota).
  }
}

function getAiApiKey(provider) {
  var keyInput = document.getElementById('ai-api-key-input');
  var rememberCheckbox = document.getElementById('remember-ai-api-key');
  var key = keyInput ? String(keyInput.value || '').trim() : '';

  if (rememberCheckbox && rememberCheckbox.checked) {
    persistAiKey(String(provider || 'openai').trim(), key);
  }

  return key;
}

function getOpenAiApiKey() {
  return getAiApiKey('openai');
}

// ── Phrase Handling ──────────────────────────────────────────────────────────

function phraseHandlingsRef(uid) {
  return userRef(uid).collection('phraseHandlings');
}

function subscribePhraseHandlings() {
  if (!_uid) return;
  if (_unsubscribePhraseHandlings) _unsubscribePhraseHandlings();

  _unsubscribePhraseHandlings = phraseHandlingsRef(_uid).onSnapshot(function(snapshot) {
    _phraseHandlings = snapshot.docs.map(function(doc) {
      var data = doc.data() || {};
      data.id = doc.id;
      data.name = String(data.name || '').trim() || 'Untitled';
      data.text = String(data.text || '');
      data.folder = normalizeTemplateFolderName(data.folder);
      return data;
    }).sort(function(a, b) {
      return a.name.localeCompare(b.name);
    });

    renderPhraseHandlingFolderOptions();
    renderPhraseHandlingOptions();
    syncDraftPhraseHandlingSelection();
    renderPhraseHandlingChecklist();
  }, function(err) {
    console.error('phrase handlings subscription error:', err);
  });
}

function subscribePhraseHandlingFolders() {
  if (!_uid) return;
  if (_unsubscribePhraseHandlingFolders) _unsubscribePhraseHandlingFolders();

  _unsubscribePhraseHandlingFolders = phraseHandlingFoldersRef(_uid).onSnapshot(function(snapshot) {
    _phraseHandlingFolders = snapshot.docs.map(function(doc) {
      var data = doc.data() || {};
      return {
        id: doc.id,
        name: normalizeTemplateFolderName(data.name || doc.id)
      };
    }).filter(function(folder) {
      return !!folder.name;
    }).sort(function(a, b) {
      return a.name.localeCompare(b.name);
    });

    renderPhraseHandlingFolderOptions();
    renderPhraseHandlingOptions();
    renderPhraseHandlingChecklist();
  }, function(err) {
    console.error('phrase handling folders subscription error:', err);
    setReportStatus('Failed to load phrase handling folders: ' + ((err && err.message) || 'Unknown error.'), true);
  });
}

function getAllPhraseHandlingFolderNames() {
  var seen = {};
  var names = [];

  _phraseHandlingFolders.forEach(function(folder) {
    var name = normalizeTemplateFolderName(folder && folder.name);
    if (!name || seen[name.toLowerCase()]) return;
    seen[name.toLowerCase()] = true;
    names.push(name);
  });

  _phraseHandlings.forEach(function(item) {
    var name = normalizeTemplateFolderName(item && item.folder);
    if (!name || seen[name.toLowerCase()]) return;
    seen[name.toLowerCase()] = true;
    names.push(name);
  });

  return names.sort(function(a, b) {
    return a.localeCompare(b);
  });
}

function renderPhraseHandlingFolderOptions() {
  var editorSelect = document.getElementById('phrase-handling-folder-select');
  var filterSelect = document.getElementById('phrase-handling-folder-filter-select');
  var folderNames = getAllPhraseHandlingFolderNames();

  if (editorSelect) {
    var selectedFolder = normalizeTemplateFolderName(editorSelect.value);
    var editorHtml = '<option value="">No folder</option>';
    folderNames.forEach(function(name) {
      editorHtml += '<option value="' + escapeHtmlAttr(name) + '">' + escapeHtmlText(name) + '</option>';
    });
    editorSelect.innerHTML = editorHtml;
    if (selectedFolder && folderNames.some(function(name) { return name === selectedFolder; })) {
      editorSelect.value = selectedFolder;
    } else {
      editorSelect.value = '';
    }
  }

  if (filterSelect) {
    var selectedFilter = normalizeTemplateFolderName(filterSelect.value);
    var filterHtml = '<option value="">All folders</option>';
    folderNames.forEach(function(name) {
      filterHtml += '<option value="' + escapeHtmlAttr(name) + '">' + escapeHtmlText(name) + '</option>';
    });
    filterSelect.innerHTML = filterHtml;
    if (selectedFilter && folderNames.some(function(name) { return name === selectedFilter; })) {
      filterSelect.value = selectedFilter;
    } else {
      filterSelect.value = '';
    }
  }
}

function getPhraseHandlingFolderFilter() {
  var select = document.getElementById('phrase-handling-folder-filter-select');
  return normalizeTemplateFolderName(select ? select.value : '');
}

function phraseHandlingMatchesFolderFilter(item) {
  var filter = getPhraseHandlingFolderFilter();
  if (!filter) return true;
  return normalizeTemplateFolderName(item && item.folder) === filter;
}

function getVisiblePhraseHandlings() {
  return _phraseHandlings.filter(phraseHandlingMatchesFolderFilter);
}

async function handleCreatePhraseHandlingFolder() {
  if (!_uid) return;

  var editorSelect = document.getElementById('phrase-handling-folder-select');

  var folderName = normalizeTemplateFolderName(window.prompt('New folder name:') || '');
  if (!folderName) return;

  var existing = getAllPhraseHandlingFolderNames().find(function(name) {
    return name.toLowerCase() === folderName.toLowerCase();
  });

  if (existing) {
    renderPhraseHandlingFolderOptions();
    if (editorSelect) editorSelect.value = existing;
    setReportStatus('Folder already exists. Using existing folder.', false);
    return;
  }

  try {
    await phraseHandlingFoldersRef(_uid).add({
      name: folderName,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    showToast('Folder created.');
    setReportStatus('Folder created.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to create folder.', true);
  }
}

function syncDraftPhraseHandlingSelection() {
  var selectedTemplate = getSelectedTemplate();
  if (_draftTemplatePhraseHandlingIds === null) {
    setDraftTemplatePhraseHandlingIds(getTemplatePhraseHandlingIds(selectedTemplate));
    return;
  }

  var available = getDefaultPhraseHandlingSelectionIds();
  var availableMap = {};
  available.forEach(function(id) { availableMap[id] = true; });

  var filtered = getDraftTemplatePhraseHandlingIds().filter(function(id) {
    return !!availableMap[id];
  });

  if (!filtered.length && _phraseHandlings.length && !selectedTemplate) {
    filtered = getDefaultPhraseHandlingSelectionIds();
  }

  setDraftTemplatePhraseHandlingIds(filtered);
}

function renderPhraseHandlingOptions() {
  var select = document.getElementById('phrase-handling-select');
  if (!select) return;

  var selected = String(_pendingPhraseHandlingSelection || select.value || '').trim();
  var visiblePhraseHandlings = getVisiblePhraseHandlings();
  var html = '<option value="">New phrase handling</option>';
  visiblePhraseHandlings.forEach(function(p) {
    html += '<option value="' + escapeHtmlAttr(p.id) + '">' + escapeHtmlText(p.name) + '</option>';
  });

  select.innerHTML = html;
  if (selected && visiblePhraseHandlings.some(function(p) { return p.id === selected; })) {
    select.value = selected;
  } else {
    select.value = '';
  }

  _pendingPhraseHandlingSelection = String(select.value || '').trim();
  populatePhraseHandlingEditorFromSelection();
}

function renderPhraseHandlingChecklist() {
  var container = document.getElementById('phrase-handling-checklist');
  if (!container) return;

  if (!_phraseHandlings.length) {
    setDraftTemplatePhraseHandlingIds([]);
    container.innerHTML = '<p class="phrase-checklist-empty muted">No phrase handling saved yet.</p>';
    return;
  }

  var checked = {};
  syncDraftPhraseHandlingSelection();
  getDraftTemplatePhraseHandlingIds().forEach(function(id) {
    checked[id] = true;
  });

  var groups = {};
  var groupOrder = [];
  _phraseHandlings.forEach(function(p) {
    var folder = normalizeTemplateFolderName(p.folder);
    if (!groups[folder]) {
      groups[folder] = [];
      groupOrder.push(folder);
    }
    groups[folder].push(p);
  });

  groupOrder.sort(function(a, b) {
    if (!a && b) return 1;
    if (a && !b) return -1;
    return a.localeCompare(b);
  });

  var html = '';
  groupOrder.forEach(function(folder) {
    var items = groups[folder];
    var checkedCount = items.filter(function(p) { return !!checked[p.id]; }).length;
    var allChecked = items.length > 0 && checkedCount === items.length;
    var someChecked = checkedCount > 0 && !allChecked;

    html += '<div class="phrase-folder-group">'
      + '<label class="phrase-folder-header">'
      + '<input type="checkbox" class="phrase-folder-check"'
      + (allChecked ? ' checked' : '') + (someChecked ? ' data-indeterminate="1"' : '') + ' />'
      + ' ' + escapeHtmlText(folder || 'No folder')
      + '</label>'
      + '<div class="phrase-folder-items">';

    items.forEach(function(p) {
      var isChecked = !!checked[p.id];
      html += '<label class="phrase-check-item">'
        + '<input type="checkbox" class="phrase-check" value="' + escapeHtmlAttr(p.id) + '"' + (isChecked ? ' checked' : '') + ' />'
        + ' ' + escapeHtmlText(p.name)
        + '</label>';
    });

    html += '</div></div>';
  });

  container.innerHTML = html;

  Array.prototype.forEach.call(container.querySelectorAll('input.phrase-folder-check[data-indeterminate="1"]'), function(cb) {
    cb.indeterminate = true;
  });
}

function getSelectedPhraseHandling() {
  var select = document.getElementById('phrase-handling-select');
  var id = select ? String(select.value || '').trim() : '';
  if (!id) return null;
  return _phraseHandlings.find(function(p) { return p.id === id; }) || null;
}

function populatePhraseHandlingEditorFromSelection() {
  var selected = getSelectedPhraseHandling();
  var nameEl = document.getElementById('phrase-handling-name');
  var textEl = document.getElementById('phrase-handling-text');
  var folderEl = document.getElementById('phrase-handling-folder-select');

  if (!nameEl || !textEl) return;

  if (!selected) {
    nameEl.value = '';
    textEl.value = '';
    if (folderEl) folderEl.value = getPhraseHandlingFolderFilter();
    return;
  }

  nameEl.value = String(selected.name || '');
  textEl.value = String(selected.text || '');
  if (folderEl) folderEl.value = normalizeTemplateFolderName(selected.folder);
}

function getPhraseHandlingEditorState() {
  var nameEl = document.getElementById('phrase-handling-name');
  var textEl = document.getElementById('phrase-handling-text');
  var folderEl = document.getElementById('phrase-handling-folder-select');
  return {
    name: nameEl ? String(nameEl.value || '').trim() : '',
    text: textEl ? String(textEl.value || '').trim() : '',
    folder: normalizeTemplateFolderName(folderEl ? folderEl.value : '')
  };
}

async function handleSavePhraseHandling() {
  if (!_uid) return;

  var state = getPhraseHandlingEditorState();
  if (!state.text) {
    setReportStatus('Phrase handling instructions cannot be empty.', true);
    return;
  }

  var selected = getSelectedPhraseHandling();
  var phraseId = selected ? String(selected.id || '').trim() : '';
  var name = state.name || 'Unnamed';

  var payload = {
    name: name,
    text: state.text,
    folder: state.folder,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    createdAt: selected && selected.createdAt ? selected.createdAt : firebase.firestore.FieldValue.serverTimestamp()
  };

  try {
    if (phraseId) {
      await phraseHandlingsRef(_uid).doc(phraseId).set(payload, { merge: true });
      _pendingPhraseHandlingSelection = phraseId;
    } else {
      var ref = await phraseHandlingsRef(_uid).add(payload);
      _pendingPhraseHandlingSelection = ref.id;
    }
    var filterSelect = document.getElementById('phrase-handling-folder-filter-select');
    if (filterSelect) filterSelect.value = state.folder;
    showToast('Phrase handling saved.');
    setReportStatus('Phrase handling saved.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to save phrase handling.', true);
  }
}

async function handleDeletePhraseHandling() {
  if (!_uid) return;

  var selected = getSelectedPhraseHandling();
  if (!selected) {
    setReportStatus('Select a phrase handling to delete.', true);
    return;
  }

  var ok = window.confirm('Delete "' + selected.name + '"? This cannot be undone.');
  if (!ok) return;

  try {
    await phraseHandlingsRef(_uid).doc(selected.id).delete();
    _pendingPhraseHandlingSelection = '';
    populatePhraseHandlingEditorFromSelection();
    showToast('Phrase handling deleted.');
    setReportStatus('Phrase handling deleted.', false);
  } catch (err) {
    setReportStatus((err && err.message) || 'Failed to delete phrase handling.', true);
  }
}

function getActivePhraseHandlingText() {
  var lines = [];
  getSelectedPhraseHandlingIds().forEach(function(id) {
    var ph = _phraseHandlings.find(function(p) { return p.id === id; });
    if (ph && String(ph.text || '').trim()) {
      lines.push(String(ph.text).trim());
    }
  });
  return lines.join('\n');
}

function handlePhraseChecklistChange(event) {
  var target = event && event.target ? event.target : null;
  if (!target || !target.classList) return;

  if (target.classList.contains('phrase-folder-check')) {
    var group = target.closest ? target.closest('.phrase-folder-group') : null;
    if (group) {
      Array.prototype.forEach.call(group.querySelectorAll('input.phrase-check'), function(cb) {
        cb.checked = target.checked;
      });
    }
    target.indeterminate = false;
    setDraftTemplatePhraseHandlingIds(getSelectedPhraseHandlingIds());
    persistSelectedPhraseHandlingIdsForCurrentTemplate();
    return;
  }

  if (!target.classList.contains('phrase-check')) return;

  setDraftTemplatePhraseHandlingIds(getSelectedPhraseHandlingIds());
  persistSelectedPhraseHandlingIdsForCurrentTemplate();
}

function handleUseTemplateDirect() {
  var templateState = getTemplateEditorState();
  var selectedTemplate = getSelectedTemplate();
  var body = templateState.body || (selectedTemplate ? selectedTemplate.body : '');
  var outputEl = document.getElementById('report-output');
  if (!outputEl) return;

  if (!body) {
    setReportStatus('No template body to use. Select or create a template first.', true);
    return;
  }

  // Template text describes a typical study, not this patient, so it is marked like any other addition.
  var reviewSources = [(document.getElementById('report-findings-input') || {}).value, getReportIndication(), getReportStudyType()];
  var parsedSections = parseReportSectionsFromText(body);
  var parsedKeys = dedupeSectionKeys(Object.keys(parsedSections));
  if (parsedKeys.length) {
    var filteredSections = filterReportSections(parsedSections, getFindingsImpressionOnlyEnabled());
    var formatted = formatSectionsUsingTemplateLayout(filteredSections, body);
    setReportOutputAndRecord(formatted || body, reviewSources, 'full');
  } else {
    setReportOutputAndRecord(body, reviewSources, 'full');
  }

  setReportStatus('Template placed in output. Edit as needed.', false);
  showToast('Template applied directly.');
}

function inferStudyTypeFromTemplate(template) {
  if (!template) return '';

  var name = String(template.name || '').trim();
  if (name) return name;

  var explicit = String(template.studyType || '').trim();
  if (explicit) return explicit;
  return '';
}

function applyTemplateContextToGenerationFields(template) {
  var studyTypeInput = document.getElementById('report-study-type-input');
  if (!studyTypeInput) return;

  var nextStudyType = inferStudyTypeFromTemplate(template);
  studyTypeInput.value = nextStudyType || '';
}

// ─────────────────────────────────────────────────────────────────────────────

function buildReportPrompt(payload) {
  var outputMode = String(payload.outputMode || 'full').trim();
  var chatModeEnabled = !!payload.chatModeEnabled;
  var templateText = String(payload.templateText || '').trim();
  var hasTemplate = !!templateText;

  var instructions = [
    'You are a subspecialty-experienced radiologist generating a high-quality diagnostic report draft.',
    'Return valid JSON only. Do not return markdown fences or prose outside JSON.',
    'Do not invent findings that are not in the input. Use medically appropriate uncertainty language when needed.',
    'Apply phraseHandlingRules exactly when they are provided.',
    getLimitationRule()
  ];

  if (outputMode === 'impression') {
    instructions.push('Generate only the Impression text directly from findings and prioritize clinically important conclusions.');
    instructions.push.apply(instructions, getImpressionStyleRules());
    instructions.push('Keep wording decisive, specific, and actionable.');
  } else if (outputMode === 'improve-impression') {
    instructions.push('Rewrite the provided impression text for clarity and professionalism without changing its clinical meaning, tightening it wherever it is more verbose than necessary.');
    instructions.push.apply(instructions, getImpressionStyleRules());
  } else if (outputMode === 'differential') {
    instructions.push.apply(instructions, getDifferentialDiagnosisRules());
  } else if (outputMode === 'improve-finding') {
    instructions.push('Rewrite the finding text as if a medical intern wrote it, then upgrade it to the voice of an expert subspecialty radiologist.');
    instructions.push('Make a substantive rewrite, not a light polish: correct terminology, tighten structure, clarify anatomy and laterality, and replace vague or awkward wording with standard radiology phrasing while preserving the original clinical meaning.');
    instructions.push('Keep all clinically relevant facts, but express them in polished radiology language with the precision and confidence expected from a subspecialist report.');
  } else if (hasTemplate) {
    instructions.push('Use the template field labels (lines ending in a colon) as section keys and preserve their order.');
    instructions.push('Sort each finding into the best matching template field.');
    if (outputMode === 'full-keep-findings') {
      instructions.push('Keep finding language exact while sorting into sections; do not paraphrase or improve wording.');
    } else {
      instructions.push('Improve language for clarity and professionalism while preserving original clinical meaning.');
    }
    instructions.push('Findings that do not match any template field must go into an Other section.');
    instructions.push('If no input findings apply to a template field, keep that field text exactly the same as templateSectionDefaults for that field.');
    instructions.push('If the input says nothing about a section and it has no default text, provide concise anatomy-appropriate pertinent negatives.');
    instructions.push('If the template does not contain Impression, include an Impression section at the end.');
    instructions.push.apply(instructions, getImpressionStyleRules());
  } else {
    instructions.push('Generate a full report from findings and study context.');
    if (outputMode === 'full-keep-findings') {
      instructions.push('Keep finding language exact; organize and sort findings without paraphrasing.');
    } else {
      instructions.push('Improve language for clarity and professionalism while preserving original clinical meaning.');
    }
    instructions.push('Include pertinent negatives appropriate for the study type when clinically justified.');
    instructions.push.apply(instructions, getImpressionStyleRules());
  }

  if (chatModeEnabled) {
    if (isImpressionMode(outputMode)) {
      instructions.push('Output shape must be exactly: {"impression":"...","followUpQuestions":[{"question":"...","rationale":"..."}]}.');
    } else if (outputMode === 'differential') {
      instructions.push('Output shape must be exactly: {"differentialDiagnosis":["...","..."],"followUpQuestions":[{"question":"...","rationale":"..."}]}.');
    } else if (outputMode === 'improve-finding') {
      instructions.push('Output shape must be exactly: {"improvedFinding":"...","followUpQuestions":[{"question":"...","rationale":"..."}]}.');
    } else {
      instructions.push('Output shape must be exactly: {"sections":{"FIELD_NAME":"...","FIELD_NAME":"...","Other":"...","Impression":"..."},"followUpQuestions":[{"question":"...","rationale":"..."}]}.');
    }
    instructions.push('Generate the requested draft first, then include 0-4 concise follow-up questions that would materially improve report quality if answered.');
    instructions.push('Ask only clinically meaningful missing details. Example: if aortic dissection is described without flap location, ask for flap location.');
    instructions.push('If no high-value clarifications are needed, return an empty followUpQuestions array.');
  } else if (isImpressionMode(outputMode)) {
    instructions.push('Output shape must be exactly: {"impression":"..."}.');
  } else if (outputMode === 'differential') {
    instructions.push('Output shape must be exactly: {"differentialDiagnosis":["...","..."]}.');
  } else if (outputMode === 'improve-finding') {
    instructions.push('Output shape must be exactly: {"improvedFinding":"..."}.');
  } else if (hasTemplate) {
    instructions.push('Output shape must be exactly: {"sections":{"FIELD_NAME":"...","FIELD_NAME":"...","Other":"...","Impression":"..."}}.');
  } else {
    instructions.push('Output shape must be exactly: {"sections":{"Findings":"...","Impression":"..."}}.');
  }


  var context = {
    outputMode: outputMode,
    chatModeEnabled: chatModeEnabled,
    studyType: payload.studyType || '',
    indication: payload.indication || '',
    findingsInput: payload.findings || '',
    templateText: templateText,
    templateFields: extractTemplateFieldNames(templateText),
    templateSectionDefaults: extractTemplateSectionDefaults(templateText),
    phraseHandlingRules: payload.phraseHandlingText || ''
  };

  return {
    system: instructions.join('\n'),
    user: JSON.stringify(context)
  };
}

function extractTemplateFieldNames(templateText) {
  var lines = String(templateText || '').split(/\r?\n/);
  var seen = {};
  var fields = [];

  lines.forEach(function(line) {
    var match = String(line || '').match(/^\s*([A-Za-z][A-Za-z0-9\s\/()&+\-]{0,60})\s*:/);
    if (!match || !match[1]) return;
    var field = String(match[1]).trim();
    var key = field.toLowerCase();
    if (!field || seen[key]) return;
    seen[key] = true;
    fields.push(field);
  });

  return fields;
}

function extractTemplateSectionDefaults(templateText) {
  var lines = String(templateText || '').split(/\r?\n/);
  var sections = {};
  var currentField = null;
  var buffer = [];

  function flushBuffer() {
    if (!currentField) return;
    sections[currentField] = buffer.join('\n').trim();
  }

  lines.forEach(function(line) {
    var raw = String(line || '');
    var match = raw.match(/^\s*([A-Za-z][A-Za-z0-9\s\/()&+\-]{0,60})\s*:\s*(.*)$/);
    if (match && match[1]) {
      flushBuffer();
      currentField = String(match[1]).trim();
      buffer = [];
      var inlineText = String(match[2] || '').trim();
      if (inlineText) buffer.push(inlineText);
      return;
    }

    if (currentField) {
      buffer.push(raw);
    }
  });

  flushBuffer();
  return sections;
}

function extractJsonObject(text) {
  var raw = String(text || '').trim();
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch (err) {
    // Continue and attempt to parse the first JSON object in free text.
  }

  var first = raw.indexOf('{');
  var last = raw.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) return null;

  var candidate = raw.slice(first, last + 1);
  try {
    return JSON.parse(candidate);
  } catch (err2) {
    return null;
  }
}

async function generateWithBrowserAiProvider(payload) {
  var provider = String(payload.provider || 'openai').trim() || 'openai';
  var providerConfig = getAiProviderConfig(provider);
  if (!_uid || !appAuth.currentUser) {
    throw new Error('Sign in required before generating a report.');
  }

  var prompt = payload && payload.promptOverride ? payload.promptOverride : buildReportPrompt(payload || {});
  var model = String(payload.model || providerConfig.defaultModel || '').trim();
  var idToken = await appAuth.currentUser.getIdToken();
  var endpoint = resolveAiProxyEndpoint();
  var keyInput = document.getElementById('ai-api-key-input');
  var providerApiKey = keyInput ? String(keyInput.value || '').trim() : '';

  var response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + idToken
    },
    body: JSON.stringify({
      provider: provider,
      model: model,
      providerApiKey: providerApiKey,
      prompt: {
        system: String(prompt.system || ''),
        user: String(prompt.user || '')
      }
    })
  });

  var data = await response.json().catch(function() { return {}; });
  if (!response.ok) {
    var msg = (data && data.error && data.error.message) || (providerConfig.label + ' request failed (' + response.status + ').');
    throw new Error(msg);
  }

  var content = String(data && data.content || '');

  var parsed = extractJsonObject(content);
  if (parsed && typeof parsed === 'object') {
    return { data: parsed };
  }

  return { data: { text: content } };
}

function resolveAiProxyEndpoint() {
  if (typeof AI_PROXY_URL === 'string' && String(AI_PROXY_URL || '').trim()) {
    return String(AI_PROXY_URL).trim();
  }

  var projectId = '';

  try {
    if (typeof firebase !== 'undefined' && firebase.app) {
      var app = firebase.app();
      projectId = String((app && app.options && app.options.projectId) || '').trim();
    }
  } catch (err) {
    projectId = '';
  }

  if (!projectId) return '/api/generate';

  return 'https://us-central1-' + projectId + '.cloudfunctions.net/aiProxy';
}

function getSelectedAiProvider() {
  var select = document.getElementById('ai-provider-select');
  var provider = select ? String(select.value || 'openai').trim() : 'openai';
  return AI_PROVIDER_CONFIG[provider] ? provider : 'openai';
}

function getSelectedAiModel() {
  var select = document.getElementById('ai-model-input');
  if (!select) {
    return getAiProviderConfig(getSelectedAiProvider()).defaultModel;
  }
  return String(select.value || '').trim() || getAiProviderConfig(getSelectedAiProvider()).defaultModel;
}

function setReportStatus(message, isError) {
  var el = document.getElementById('report-status');
  if (!el) return;
  el.textContent = message || '';
  el.style.color = isError ? 'var(--danger)' : 'var(--ink-muted)';
}

function showToast(message) {
  var el = document.getElementById('toast');
  if (!el) return;

  el.textContent = String(message || '');
  el.style.display = 'block';
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(function() {
    el.style.display = 'none';
  }, 2600);
}

function stripRtfToText(raw) {
  var text = String(raw || '');
  text = text.replace(/\\par[d]?\b/gi, '\n');
  text = text.replace(/\\line\b/gi, '\n');
  text = text.replace(/\\'([0-9a-fA-F]{2})/g, function(_, hex) {
    return String.fromCharCode(parseInt(hex, 16));
  });
  text = text.replace(/\\[a-z]+-?\d* ?/gi, '');
  text = text.replace(/\\([{}\\])/g, '$1');
  text = text.replace(/[{}]/g, '');
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function escapeHtmlText(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeHtmlAttr(value) {
  return escapeHtmlText(value).replace(/`/g, '&#096;');
}
