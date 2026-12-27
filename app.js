(function () {
  'use strict';

  const DATA = window.QUIZ_DATA;
  const QUESTIONS = DATA.questions;
  const SCOREABLE_TOTAL = QUESTIONS.filter((item) => item.scoreable).length;
  const REVIEW_TOTAL = QUESTIONS.length - SCOREABLE_TOTAL;
  const TYPE_LABELS = {
    single: '单选题',
    multiple: '多选题',
    recall: '填空回忆',
    review: '待核对'
  };
  const KEYS = {
    progress: 'yj_h5_progress_v1',
    favorites: 'yj_h5_favorites_v1',
    wrongBook: 'yj_h5_wrongbook_v1',
    notes: 'yj_h5_notes_v1'
  };

  const topbar = document.getElementById('topbar');
  const main = document.getElementById('main');
  const bottombar = document.getElementById('bottombar');
  const modalRoot = document.getElementById('modal-root');
  const toastElement = document.getElementById('toast');

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function readStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : clone(fallback);
    } catch (error) {
      return clone(fallback);
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      showToast('本地存储不可用，进度可能无法保存');
    }
  }

  function defaultProgress() {
    return {
      currentIndex: 0,
      answered: {},
      shownGroups: [],
      resultDismissed: false,
      reviewRevealed: {}
    };
  }

  function normalizeProgress(value) {
    const base = defaultProgress();
    if (!value || typeof value !== 'object') return base;
    return {
      currentIndex: Number.isFinite(Number(value.currentIndex))
        ? Math.max(0, Math.min(QUESTIONS.length - 1, Number(value.currentIndex)))
        : 0,
      answered: value.answered && typeof value.answered === 'object' ? value.answered : {},
      shownGroups: Array.isArray(value.shownGroups) ? Array.from(new Set(value.shownGroups.map(Number))) : [],
      resultDismissed: Boolean(value.resultDismissed),
      reviewRevealed: value.reviewRevealed && typeof value.reviewRevealed === 'object' ? value.reviewRevealed : {}
    };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function saveProgress() {
    writeStorage(KEYS.progress, progress);
  }

  let progress = normalizeProgress(readStorage(KEYS.progress, defaultProgress()));
  let favorites = Array.from(new Set(readStorage(KEYS.favorites, []).map(String)));
  let wrongBook = readStorage(KEYS.wrongBook, {});
  let notes = readStorage(KEYS.notes, {});
  let view = 'quiz';
  let activeQuestionId = '';
  let draft = { selected: [], recallText: '', recallRevealed: false };
  let listFilter = 'all';
  let modal = null;
  let toastTimer = null;

  function currentQuestion() {
    return QUESTIONS[progress.currentIndex] || QUESTIONS[0];
  }

  function isSubmitted(id) {
    return Boolean(progress.answered[id] && progress.answered[id].submitted);
  }

  function syncDraft() {
    const question = currentQuestion();
    if (activeQuestionId === question.id) return;
    activeQuestionId = question.id;
    const answer = progress.answered[question.id];
    draft = {
      selected: answer ? (answer.selected || []).slice() : [],
      recallText: answer ? answer.userAnswerText || '' : '',
      recallRevealed: Boolean(answer && answer.submitted)
    };
  }

  function showToast(message) {
    if (!toastElement) return;
    toastElement.textContent = message;
    toastElement.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastElement.classList.remove('show'), 1800);
  }

  function sameAnswer(left, right) {
    const leftValue = Array.from(new Set(left || [])).map(String).sort();
    const rightValue = Array.from(new Set(right || [])).map(String).sort();
    return JSON.stringify(leftValue) === JSON.stringify(rightValue);
  }

  function answerText(question, labels) {
    if (!labels || !labels.length) return '未作答';
    const optionMap = {};
    (question.options || []).forEach((option) => {
      optionMap[option.label] = option.text;
    });
    return labels.map((label) => `${label}. ${optionMap[label] || ''}`.trim()).join('；');
  }

  function correctText(question) {
    return question.reference || question.answerText || (question.answer || []).join('、') || '未提供';
  }

  function formatAccuracy(correct, total) {
    return total ? `${((correct / total) * 100).toFixed(1)}%` : '0.0%';
  }

  function saveAnswered(question, details) {
    progress.answered[question.id] = {
      ...details,
      submitted: true,
      answeredAt: Date.now()
    };
    progress.resultDismissed = false;
    saveProgress();

    const answer = progress.answered[question.id];
    if (!answer.isCorrect) {
      const now = Date.now();
      const existing = wrongBook[question.id] || {};
      wrongBook[question.id] = {
        id: question.id,
        userAnswer: answer.selected || [],
        userAnswerText: answer.userAnswerText || '未填写',
        correctAnswer: question.answer || [],
        correctAnswerText: correctText(question),
        wrongCount: Number(existing.wrongCount || 0) + 1,
        lastWrongAt: now,
        lastUpdatedAt: now,
        mastered: false
      };
    } else if (wrongBook[question.id]) {
      wrongBook[question.id] = {
        ...wrongBook[question.id],
        mastered: true,
        lastUpdatedAt: Date.now()
      };
    }
    writeStorage(KEYS.wrongBook, wrongBook);
    activeQuestionId = question.id;
    draft.recallRevealed = true;
    scheduleGroupSummary(question.group);
  }

  function submitChoice(labels) {
    const question = currentQuestion();
    if (!question.scoreable || isSubmitted(question.id)) return;
    const selected = labels.slice().sort();
    const isCorrect = sameAnswer(selected, question.answer);
    saveAnswered(question, {
      selected,
      isCorrect,
      userAnswerText: answerText(question, selected),
      selfRated: false
    });
    if (navigator.vibrate) navigator.vibrate(isCorrect ? 12 : 22);
    render();
  }

  function submitRecall(isCorrect) {
    const question = currentQuestion();
    if (question.type !== 'recall' || isSubmitted(question.id)) return;
    saveAnswered(question, {
      selected: [],
      isCorrect: Boolean(isCorrect),
      userAnswerText: (draft.recallText || '').trim() || '未填写回忆答案',
      selfRated: true
    });
    render();
  }

  function groupStatus(groupNo) {
    const start = (groupNo - 1) * 10;
    const groupQuestions = QUESTIONS.slice(start, start + 10);
    const scoreable = groupQuestions.filter((item) => item.scoreable);
    let correct = 0;
    const wrongNumbers = [];
    scoreable.forEach((question) => {
      const answer = progress.answered[question.id];
      if (answer && answer.submitted) {
        if (answer.isCorrect) correct += 1;
        else wrongNumbers.push(question.sequence);
      }
    });
    return {
      groupNo,
      start,
      groupQuestions,
      scoreable,
      complete: scoreable.every((question) => isSubmitted(question.id)),
      correct,
      wrong: wrongNumbers.length,
      pending: groupQuestions.length - scoreable.length,
      wrongNumbers,
      accuracy: formatAccuracy(correct, scoreable.length)
    };
  }

  function scheduleGroupSummary(groupNo) {
    setTimeout(() => {
      if (view !== 'quiz' || modal) return;
      const status = groupStatus(groupNo);
      if (!status.complete || progress.shownGroups.includes(groupNo)) return;
      progress.shownGroups.push(groupNo);
      saveProgress();
      modal = { type: 'group', data: status };
      render();
    }, 360);
  }

  function resultStats() {
    const scoreable = QUESTIONS.filter((item) => item.scoreable);
    let correct = 0;
    let answered = 0;
    const wrongNumbers = [];
    scoreable.forEach((question) => {
      const answer = progress.answered[question.id];
      if (answer && answer.submitted) {
        answered += 1;
        if (answer.isCorrect) correct += 1;
        else wrongNumbers.push(question.sequence);
      }
    });
    return {
      total: QUESTIONS.length,
      scoreable: scoreable.length,
      answered,
      correct,
      wrong: answered - correct,
      unanswered: scoreable.length - answered,
      pending: REVIEW_TOTAL,
      wrongNumbers,
      accuracy: formatAccuracy(correct, scoreable.length)
    };
  }

  function attemptResult() {
    const stats = resultStats();
    if (stats.unanswered > 0) {
      const first = QUESTIONS.find((item) => item.scoreable && !isSubmitted(item.id));
      modal = {
        type: 'unanswered',
        data: {
          count: stats.unanswered,
          firstNumber: first.sequence,
          firstIndex: QUESTIONS.findIndex((item) => item.id === first.id)
        }
      };
      render();
      return;
    }
    modal = { type: 'result', data: stats };
    render();
  }

  function renderTopbar() {
    if (view !== 'quiz') {
      const titles = { favorites: '收藏夹', wrongbook: '错题本', review: '待核对清单' };
      topbar.innerHTML = `
        <div class="top-card">
          <div class="top-row">
            <button class="favorite-button" data-action="back-quiz">← 返回刷题</button>
            <strong>${escapeHtml(titles[view] || '列表')}</strong>
          </div>
        </div>`;
      return;
    }

    const question = currentQuestion();
    const groupNo = question.group;
    const start = (groupNo - 1) * 10;
    const end = Math.min(start + 10, QUESTIONS.length);
    const group = groupStatus(groupNo);
    const isFavorite = favorites.includes(question.id);
    topbar.innerHTML = `
      <div class="top-card">
        <div class="top-row">
          <div class="brand-progress">
            <span class="brand">一建刷题</span>
            <span class="index-current">${progress.currentIndex + 1}</span>
            <span class="index-total">/${QUESTIONS.length}</span>
          </div>
          <button class="favorite-button ${isFavorite ? 'is-favorite' : ''}" data-action="toggle-favorite">
            ${isFavorite ? '★ 已收藏' : '☆ 收藏'}
          </button>
        </div>
        <div class="group-row">
          <span>第 ${groupNo} 组 · ${start + 1}—${end}</span>
          <span class="group-progress">本组 ${group.scoreable.filter((item) => isSubmitted(item.id)).length}/${group.scoreable.length}</span>
        </div>
        <div class="quick-row">
          <button class="quick-link" data-action="view" data-view="favorites">收藏夹 ${favorites.length}</button>
          <button class="quick-link" data-action="view" data-view="wrongbook">错题本 ${Object.keys(wrongBook).length}</button>
          <button class="quick-link" data-action="view" data-view="review">待核对 ${REVIEW_TOTAL}</button>
          <button class="quick-link is-result" data-action="open-result">成绩</button>
        </div>
      </div>`;
  }

  function optionClass(question, option) {
    const answer = progress.answered[question.id];
    const submitted = Boolean(answer && answer.submitted);
    const selected = draft.selected.includes(option.label);
    if (submitted) {
      const isAnswer = question.answer.includes(option.label);
      if (isAnswer) return 'option option-correct';
      if (selected) return 'option option-wrong';
      return 'option option-dim';
    }
    return selected ? 'option option-selected' : 'option';
  }

  function optionMark(question, option) {
    const answer = progress.answered[question.id];
    const submitted = Boolean(answer && answer.submitted);
    const selected = draft.selected.includes(option.label);
    if (submitted) {
      if (question.answer.includes(option.label)) return '✓';
      if (selected) return '✕';
      return '';
    }
    return selected && question.type === 'multiple' ? '✓' : '';
  }

  function renderExplanation(question, answer, mode) {
    let className = 'explanation';
    let icon = 'i';
    let title = '参考信息';
    let desc = '查看标准答案与说明';
    if (mode === 'review') {
      className += ' review';
      icon = 'i';
      title = '参考信息';
      desc = '本题待核对，不计入正确率';
    } else if (answer && answer.isCorrect) {
      className += ' correct';
      icon = '✓';
      title = answer.selfRated ? '自评：已答对' : '回答正确';
      desc = answer.selfRated ? '已按标准答案完成自评' : '已掌握这道题的核心考点';
    } else if (answer) {
      className += ' wrong';
      icon = '✕';
      title = answer.selfRated ? '自评：未答对' : '回答错误';
      desc = '本题已自动加入错题本';
    }

    const showUser = mode !== 'review' && answer && answer.submitted;
    return `
      <section class="${className}">
        <div class="result-banner">
          <span class="result-icon">${icon}</span>
          <div>
            <div class="result-title">${title}</div>
            <div class="result-desc">${desc}</div>
          </div>
        </div>
        <div class="answer-row">
          <span class="answer-label">${mode === 'review' ? '当前参考' : '正确答案'}</span>
          <span class="answer-value ${mode === 'review' ? '' : 'answer-green'}">${escapeHtml(correctText(question))}</span>
        </div>
        ${showUser ? `
          <div class="answer-row">
            <span class="answer-label">你的答案</span>
            <span class="answer-value ${answer.isCorrect ? 'answer-green' : 'answer-red'}">${escapeHtml(answer.userAnswerText || '未作答')}</span>
          </div>` : ''}
        <div class="explain-section">
          <div class="section-title">考点解析</div>
          <div class="section-text">${escapeHtml(question.explanation)}</div>
        </div>
        <div class="explain-section">
          <div class="section-title">核心考点</div>
          <div class="section-text">${escapeHtml(question.knowledgePoint)}</div>
        </div>
        <div class="source-foot">来源：${escapeHtml(question.sourceSection)}${question.originalType === 'fill' ? ' · 原填空题严格模式' : ''}</div>
      </section>`;
  }

  function renderQuiz() {
    syncDraft();
    const question = currentQuestion();
    const answer = progress.answered[question.id];
    const submitted = Boolean(answer && answer.submitted);
    const tagClass = `tag-${question.type}`;
    const options = (question.options || []).map((option) => `
      <button
        type="button"
        class="${optionClass(question, option)}"
        data-action="option"
        data-label="${escapeHtml(option.label)}"
        ${submitted ? 'disabled' : ''}
      >
        <span class="option-label">${escapeHtml(option.label)}</span>
        <span class="option-text">${escapeHtml(option.text)}</span>
        <span class="option-mark">${optionMark(question, option)}</span>
      </button>`).join('');

    let body = '';
    if (question.type === 'single' || question.type === 'multiple') {
      body = `
        <div class="options">${options}</div>
        ${question.type === 'multiple' && !submitted ? `
          <button class="submit-main" data-action="submit-multiple" ${draft.selected.length ? '' : 'disabled'}>
            提交答案${draft.selected.length ? `（已选 ${draft.selected.length} 项）` : ''}
          </button>` : ''}
        ${submitted ? renderExplanation(question, answer, 'choice') : ''}`;
    } else if (question.type === 'recall') {
      const revealed = draft.recallRevealed || submitted;
      body = `
        <div class="recall-box">
          <div class="box-title">回忆作答</div>
          <div class="box-hint">严格版不生成虚构选项。请先回忆并输入答案，再查看原答案并如实自评。</div>
          <textarea class="note-input" data-input="recall" maxlength="500" placeholder="输入你的回忆答案，也可以留空直接查看标准答案" ${submitted ? 'readonly' : ''}>${escapeHtml(draft.recallText)}</textarea>
          ${!revealed ? '<button class="reveal-button" data-action="reveal-recall">查看标准答案</button>' : ''}
        </div>
        ${revealed ? renderExplanation(question, answer, 'recall') : ''}
        ${revealed && !submitted ? `
          <div class="self-buttons">
            <button class="self-button correct" data-action="self-correct">我答对了</button>
            <button class="self-button wrong" data-action="self-wrong">我答错了</button>
          </div>` : ''}`;
    } else {
      const revealed = Boolean(progress.reviewRevealed[question.id]);
      body = `
        <div class="review-panel">
          <div class="review-heading"><strong>本题待核对，不参与正确率统计</strong></div>
          <div class="reason-list">${(question.reviewReasons || []).map((reason) => `<span class="reason-chip">${escapeHtml(reason)}</span>`).join('')}</div>
          ${(question.options || []).length ? `<div class="preview-box">${question.options.map((option) => `${escapeHtml(option.label)}. ${escapeHtml(option.text)}`).join('<br>')}</div>` : ''}
          <button class="reveal-button" data-action="toggle-review">${revealed ? '收起参考信息与说明' : '查看参考信息与说明'}</button>
          <div class="box-title" style="margin-top:14px">我的核对笔记</div>
          <textarea class="note-input" data-input="review-note" maxlength="500" placeholder="记录核对结果、教材页码或补充答案...">${escapeHtml(notes[question.id] || '')}</textarea>
          <div class="box-hint">笔记仅保存在当前浏览器，输入时自动保存。</div>
        </div>
        ${revealed ? renderExplanation(question, null, 'review') : ''}`;
    }

    main.innerHTML = `
      <article class="question-card">
        <div class="tag-row">
          <span class="tag ${tagClass}">${TYPE_LABELS[question.type] || '题目'}</span>
          ${question.originalType === 'fill' ? '<span class="tag tag-neutral">原填空题·严格模式</span>' : ''}
          <span class="tag tag-neutral sequence-tag">题库第 ${question.sequence} 题</span>
        </div>
        <div class="source-line">${escapeHtml(question.sourceImage)}${question.originalNumber ? ` · 原题号 ${escapeHtml(question.originalNumber)}` : ''}</div>
        <div class="stem">${escapeHtml(question.stem)}</div>
        ${body}
      </article>`;

    const currentGroup = groupStatus(question.group);
    if (currentGroup.complete && !progress.shownGroups.includes(question.group)) {
      scheduleGroupSummary(question.group);
    }
  }

  function filteredFavoriteItems() {
    const favoriteMap = new Set(favorites);
    return QUESTIONS
      .map((question, index) => ({ question, index }))
      .filter((entry) => favoriteMap.has(entry.question.id));
  }

  function renderFavorites() {
    const items = filteredFavoriteItems();
    main.innerHTML = `
      <div class="list-header">
        <div>
          <div class="list-title">收藏题目</div>
          <div class="list-subtitle">重点题集中回看，点击即可跳转</div>
        </div>
        <span class="count-badge">${items.length}</span>
      </div>
      ${items.length ? items.map(({ question, index }) => `
        <article class="entry-card">
          <div class="entry-top">
            <span class="entry-number">第 ${question.sequence} 题 · ${TYPE_LABELS[question.type]}</span>
            <button class="small-button danger" data-action="remove-favorite" data-id="${question.id}">取消收藏</button>
          </div>
          <div class="entry-stem">${escapeHtml(question.stem)}</div>
          <div class="entry-source">${escapeHtml(question.sourceImage)}</div>
          <button class="primary-button" data-action="open-question" data-index="${index}">进入题目</button>
        </article>`).join('') : `
        <div class="empty-state">
          <div class="empty-icon">☆</div>
          <span class="empty-title">还没有收藏题目</span>
          <span class="empty-desc">回到刷题页，点击顶部“收藏”即可保存重点题。</span>
        </div>`}`;
  }

  function renderWrongBook() {
    const items = Object.values(wrongBook)
      .filter((record) => QUESTIONS.some((question) => question.id === record.id))
      .sort((left, right) => Number(right.lastWrongAt || 0) - Number(left.lastWrongAt || 0))
      .filter((record) => {
        if (listFilter === 'active') return !record.mastered;
        if (listFilter === 'mastered') return Boolean(record.mastered);
        return true;
      });
    const allRecords = Object.values(wrongBook);
    const activeCount = allRecords.filter((item) => !item.mastered).length;
    const masteredCount = allRecords.filter((item) => item.mastered).length;

    main.innerHTML = `
      <div class="banner-card blue">
        <div class="banner-kicker">自动记录 · 本地保存</div>
        <div class="banner-title">错题本</div>
        <div class="banner-desc">未掌握 ${activeCount} 道，已重做正确 ${masteredCount} 道。答错的题会自动保存。</div>
      </div>
      <div class="filter-row">
        <button class="filter-button ${listFilter === 'all' ? 'is-active' : ''}" data-action="filter" data-filter="all">全部</button>
        <button class="filter-button ${listFilter === 'active' ? 'is-active' : ''}" data-action="filter" data-filter="active">未掌握</button>
        <button class="filter-button ${listFilter === 'mastered' ? 'is-active' : ''}" data-action="filter" data-filter="mastered">已重做正确</button>
      </div>
      ${items.length ? items.map((record) => {
        const index = QUESTIONS.findIndex((question) => question.id === record.id);
        const question = QUESTIONS[index];
        return `
          <article class="entry-card">
            <div class="entry-top">
              <span class="entry-number">第 ${question.sequence} 题 · ${TYPE_LABELS[question.type]}</span>
              <span class="tag ${record.mastered ? 'tag-recall' : 'tag-review'}">${record.mastered ? '已重做正确' : `错 ${record.wrongCount} 次`}</span>
            </div>
            <div class="entry-stem">${escapeHtml(question.stem)}</div>
            <div class="preview-box">正确答案：${escapeHtml(record.correctAnswerText)}</div>
            <div class="entry-bottom">
              <span class="entry-source">${escapeHtml(question.sourceImage)}</span>
              <button class="small-button danger" data-action="remove-wrong" data-id="${record.id}">移出</button>
            </div>
            <button class="primary-button" data-action="open-wrong" data-index="${index}" data-id="${record.id}">重做此题</button>
          </article>`;
      }).join('') : `
        <div class="empty-state">
          <div class="empty-icon">✓</div>
          <span class="empty-title">该分类下没有错题</span>
          <span class="empty-desc">选择题答错或填空自评答错后会自动记录。</span>
        </div>`}`;
  }

  function renderReviewQueue() {
    const allReview = QUESTIONS
      .map((question, index) => ({ question, index }))
      .filter((entry) => !entry.question.scoreable);
    const items = allReview.filter(({ question }) => {
      if (listFilter === 'short') return question.originalType === 'short';
      if (listFilter === 'incomplete') return question.reviewReasons.some((reason) => /看不清|不完整|缺少|未转写/.test(reason));
      if (listFilter === 'supplement') return question.sourceImage.includes('补充');
      return true;
    });
    const notedCount = allReview.filter(({ question }) => Boolean(notes[question.id])).length;
    main.innerHTML = `
      <div class="banner-card">
        <div class="banner-kicker">题库质量清单</div>
        <div class="banner-title">待核对题目</div>
        <div class="banner-desc">共 ${allReview.length} 道，${notedCount} 道已记笔记。待核对题可查看并记录笔记，但不参与正确率，也不会自动进入错题本。</div>
      </div>
      <div class="filter-row">
        <button class="filter-button ${listFilter === 'all' ? 'is-active' : ''}" data-action="filter" data-filter="all">全部</button>
        <button class="filter-button ${listFilter === 'short' ? 'is-active' : ''}" data-action="filter" data-filter="short">简答题</button>
        <button class="filter-button ${listFilter === 'incomplete' ? 'is-active' : ''}" data-action="filter" data-filter="incomplete">缺题/选项</button>
        <button class="filter-button ${listFilter === 'supplement' ? 'is-active' : ''}" data-action="filter" data-filter="supplement">补充来源</button>
      </div>
      ${items.length ? items.map(({ question, index }) => `
        <article class="entry-card">
          <div class="entry-top">
            <span class="entry-number">第 ${question.sequence} 题 · ${escapeHtml(TYPE_LABELS[question.originalType] || '待核对')}</span>
            ${notes[question.id] ? '<span class="tag tag-recall">已记笔记</span>' : ''}
          </div>
          <div class="entry-stem">${escapeHtml(question.stem)}</div>
          <div class="reason-list">${question.reviewReasons.map((reason) => `<span class="reason-chip">${escapeHtml(reason)}</span>`).join('')}</div>
          <div class="preview-box">当前参考：${escapeHtml(correctText(question))}</div>
          ${notes[question.id] ? `<div class="preview-box green">我的笔记：${escapeHtml(notes[question.id])}</div>` : ''}
          <div class="entry-source">${escapeHtml(question.sourceImage)}</div>
          <button class="primary-button" data-action="open-question" data-index="${index}">进入题目核对</button>
        </article>`).join('') : `
        <div class="empty-state">
          <div class="empty-icon">✓</div>
          <span class="empty-title">该分类下没有待核对题</span>
          <span class="empty-desc">可以切换上方分类查看其他内容。</span>
        </div>`}`;
  }

  function renderBottombar() {
    if (view !== 'quiz') {
      bottombar.innerHTML = '';
      return;
    }
    const isFirst = progress.currentIndex === 0;
    const isLast = progress.currentIndex === QUESTIONS.length - 1;
    const answered = QUESTIONS.filter((item) => item.scoreable && isSubmitted(item.id)).length;
    bottombar.innerHTML = `
      <div class="bottom-row">
        <button class="nav-button nav-prev" data-action="previous" ${isFirst ? 'disabled' : ''}>← 上一题</button>
        <div class="bar-progress">
          <span class="bar-count">${answered}/${SCOREABLE_TOTAL}</span>
          <span class="bar-caption">可判分进度</span>
        </div>
        <button class="nav-button nav-next" data-action="next">${isLast ? '查看结果' : '下一题'} →</button>
      </div>`;
  }

  function renderModal() {
    if (!modal) {
      modalRoot.innerHTML = '';
      return;
    }
    if (modal.type === 'group') {
      const info = modal.data;
      modalRoot.innerHTML = `
        <div class="modal-mask" data-action="close-modal">
          <div class="modal-card" data-stop="1">
            <div class="banner-kicker" style="color:#7c899d">第 ${info.groupNo} 组 · ${info.start + 1}—${info.start + info.groupQuestions.length}</div>
            <div class="modal-title">本组完成</div>
            <div class="score-ring group">
              <span class="score-value">${info.accuracy}</span>
              <span class="score-caption">本组正确率</span>
            </div>
            <div class="stat-grid">
              <div class="stat-item"><span class="stat-number green-text">${info.correct}</span><span class="stat-caption">答对</span></div>
              <div class="stat-item"><span class="stat-number red-text">${info.wrong}</span><span class="stat-caption">答错</span></div>
              <div class="stat-item"><span class="stat-number amber-text">${info.pending}</span><span class="stat-caption">待核对</span></div>
            </div>
            ${info.wrongNumbers.length ? `<div class="wrong-line">本组错题位置：${info.wrongNumbers.join('、')}</div>` : ''}
            <button class="primary-button" data-action="close-modal">继续下一组</button>
          </div>
        </div>`;
      return;
    }
    if (modal.type === 'unanswered') {
      const info = modal.data;
      modalRoot.innerHTML = `
        <div class="modal-mask" data-action="close-modal">
          <div class="modal-card" data-stop="1">
            <div class="modal-title">还有 ${info.count} 道题未完成</div>
            <div class="modal-desc">暂时不能计算最终正确率。第一道未作答题是第 ${info.firstNumber} 题。</div>
            <button class="primary-button" data-action="jump-unanswered" data-index="${info.firstIndex}">跳到第 ${info.firstNumber} 题</button>
            <button class="secondary-button" data-action="close-modal">继续检查</button>
          </div>
        </div>`;
      return;
    }
    if (modal.type === 'result') {
      const info = modal.data;
      modalRoot.innerHTML = `
        <div class="modal-mask" data-action="close-modal">
          <div class="modal-card" data-stop="1">
            <div class="banner-kicker" style="color:#7c899d">本轮刷题结果</div>
            <div class="modal-title">答题完成</div>
            <div class="score-ring">
              <span class="score-value">${info.accuracy}</span>
              <span class="score-caption">正确率</span>
            </div>
            <div class="stat-grid">
              <div class="stat-item"><span class="stat-number">${info.total}</span><span class="stat-caption">题库总数</span></div>
              <div class="stat-item"><span class="stat-number green-text">${info.correct}</span><span class="stat-caption">答对</span></div>
              <div class="stat-item"><span class="stat-number red-text">${info.wrong}</span><span class="stat-caption">答错</span></div>
              <div class="stat-item"><span class="stat-number amber-text">${info.pending}</span><span class="stat-caption">待核对</span></div>
            </div>
            <div class="formula-note">正确率 = 答对数 ÷ 可判分题数 ${info.scoreable}。49 道待核对题不计入正确率。</div>
            ${info.wrongNumbers.length ? `<div class="wrong-line">错题位置：${info.wrongNumbers.join('、')}</div>` : ''}
            <button class="primary-button" data-action="complete-result">完成</button>
            <button class="secondary-button" data-action="restart-run">重新开始</button>
          </div>
        </div>`;
    }
  }

  function render() {
    renderTopbar();
    if (view === 'favorites') renderFavorites();
    else if (view === 'wrongbook') renderWrongBook();
    else if (view === 'review') renderReviewQueue();
    else renderQuiz();
    renderBottombar();
    renderModal();
  }

  function openQuestion(index, redo) {
    if (redo) {
      const question = QUESTIONS[index];
      delete progress.answered[question.id];
      progress.resultDismissed = false;
    }
    progress.currentIndex = Math.max(0, Math.min(QUESTIONS.length - 1, Number(index) || 0));
    saveProgress();
    view = 'quiz';
    activeQuestionId = '';
    modal = null;
    render();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function resetRun() {
    const oldRevealed = progress.reviewRevealed || {};
    progress = {
      ...defaultProgress(),
      reviewRevealed: oldRevealed
    };
    saveProgress();
    modal = null;
    view = 'quiz';
    activeQuestionId = '';
    render();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    if (target.classList.contains('modal-mask') && event.target.closest('[data-stop]')) return;
    const action = target.dataset.action;
    const question = currentQuestion();

    if (action === 'view') {
      view = target.dataset.view;
      listFilter = 'all';
      modal = null;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (action === 'back-quiz') {
      view = 'quiz';
      modal = null;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (action === 'toggle-favorite') {
      const index = favorites.indexOf(question.id);
      if (index >= 0) favorites.splice(index, 1);
      else favorites.push(question.id);
      writeStorage(KEYS.favorites, favorites);
      render();
      showToast(index >= 0 ? '已取消收藏' : '已收藏本题');
    } else if (action === 'option') {
      if (!question.scoreable || isSubmitted(question.id)) return;
      const label = target.dataset.label;
      if (question.type === 'multiple') {
        const index = draft.selected.indexOf(label);
        if (index >= 0) draft.selected.splice(index, 1);
        else draft.selected.push(label);
        draft.selected.sort();
        render();
      } else {
        draft.selected = [label];
        submitChoice(draft.selected);
      }
    } else if (action === 'submit-multiple') {
      if (draft.selected.length) submitChoice(draft.selected);
    } else if (action === 'reveal-recall') {
      draft.recallRevealed = true;
      render();
    } else if (action === 'self-correct') {
      submitRecall(true);
    } else if (action === 'self-wrong') {
      submitRecall(false);
    } else if (action === 'toggle-review') {
      progress.reviewRevealed[question.id] = !progress.reviewRevealed[question.id];
      saveProgress();
      render();
    } else if (action === 'previous') {
      if (progress.currentIndex > 0) openQuestion(progress.currentIndex - 1);
    } else if (action === 'next') {
      if (progress.currentIndex === QUESTIONS.length - 1) attemptResult();
      else openQuestion(progress.currentIndex + 1);
    } else if (action === 'open-result') {
      attemptResult();
    } else if (action === 'open-question') {
      openQuestion(target.dataset.index, false);
    } else if (action === 'open-wrong') {
      openQuestion(target.dataset.index, true);
    } else if (action === 'remove-favorite') {
      favorites = favorites.filter((id) => id !== target.dataset.id);
      writeStorage(KEYS.favorites, favorites);
      render();
      showToast('已取消收藏');
    } else if (action === 'remove-wrong') {
      if (!window.confirm('移出后将不再保留这道题的历史错误记录，确定继续吗？')) return;
      delete wrongBook[target.dataset.id];
      writeStorage(KEYS.wrongBook, wrongBook);
      render();
    } else if (action === 'filter') {
      listFilter = target.dataset.filter;
      render();
    } else if (action === 'close-modal') {
      if (target.classList.contains('modal-card')) return;
      if (modal && modal.type === 'result') {
        progress.resultDismissed = true;
        saveProgress();
      }
      modal = null;
      render();
    } else if (action === 'jump-unanswered') {
      openQuestion(target.dataset.index, false);
    } else if (action === 'complete-result') {
      progress.resultDismissed = true;
      saveProgress();
      modal = null;
      render();
    } else if (action === 'restart-run') {
      if (window.confirm('只清空本轮答题记录，收藏夹、错题本和待核对笔记都会保留。确定重新开始吗？')) resetRun();
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target.closest('[data-input]');
    if (!target) return;
    if (target.dataset.input === 'recall') {
      draft.recallText = target.value;
    } else if (target.dataset.input === 'review-note') {
      const id = currentQuestion().id;
      const value = target.value.trim();
      if (value) notes[id] = value;
      else delete notes[id];
      writeStorage(KEYS.notes, notes);
    }
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modal) {
      modal = null;
      render();
    }
  });

  render();
})();
