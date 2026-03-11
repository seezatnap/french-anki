"use client";

import Image from "next/image";
import {
  type KeyboardEvent,
  type MutableRefObject,
  startTransition,
  useEffect,
  useRef,
  useState,
} from "react";

import type {
  CardSnapshot,
  ReviewRating,
  StudySnapshot,
} from "@/lib/types";
import { computeNextReview } from "@/lib/srs";
import { formatInteger } from "@/lib/utils";

const dailyOptions = [10, 15, 20] as const;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
type RefreshableSection = "audio" | "image" | "analysis";
type AppTab = "study" | "favorites";

async function playAudioAsset(
  url: string | null | undefined,
  soundEnabled: boolean,
  activeAudio: MutableRefObject<HTMLAudioElement | null>,
) {
  if (!url || !soundEnabled) {
    return;
  }

  if (activeAudio.current) {
    activeAudio.current.pause();
    activeAudio.current.currentTime = 0;
  }

  const audio = new Audio(url);
  activeAudio.current = audio;

  try {
    await audio.play();
  } catch {
    return;
  }
}

function getAudioContext() {
  if (typeof window === "undefined") {
    return null;
  }

  const audioContextConstructor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!audioContextConstructor) {
    return null;
  }

  return new audioContextConstructor();
}

function playUiTone(kind: "flip" | "good" | "again" | "easy") {
  const context = getAudioContext();

  if (!context) {
    return;
  }

  const now = context.currentTime;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.connect(gain);
  gain.connect(context.destination);

  const profile =
    kind === "flip"
      ? { start: 480, end: 720, duration: 0.09, gain: 0.045 }
      : kind === "again"
        ? { start: 250, end: 110, duration: 0.16, gain: 0.06 }
        : kind === "easy"
          ? { start: 620, end: 980, duration: 0.18, gain: 0.065 }
          : { start: 420, end: 780, duration: 0.12, gain: 0.055 };

  oscillator.type = kind === "again" ? "sawtooth" : "triangle";
  oscillator.frequency.setValueAtTime(profile.start, now);
  oscillator.frequency.exponentialRampToValueAtTime(profile.end, now + profile.duration);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(profile.gain, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + profile.duration);
  oscillator.start(now);
  oscillator.stop(now + profile.duration);
}

function formatReviewDelay(dueAtIso: string, now = new Date()) {
  const delta = Math.max(0, new Date(dueAtIso).getTime() - now.getTime());

  if (delta < DAY) {
    if (delta < HOUR) {
      return `<${Math.max(1, Math.ceil(delta / MINUTE))}m`;
    }

    return `<${Math.ceil(delta / HOUR)}h`;
  }

  return `${Math.ceil(delta / DAY)}d`;
}

function getRatingDelayLabel(
  reviewState: CardSnapshot["reviewState"],
  rating: ReviewRating,
) {
  const isLearning = reviewState.intervalDays === 0;

  if (isLearning) {
    if (rating === 0) {
      return "<1m";
    }

    if (rating === 1) {
      return "<6m";
    }

    if (rating === 2) {
      return reviewState.repetitions === 0 ? "<10m" : "1d";
    }

    return "3d";
  }

  return formatReviewDelay(computeNextReview(reviewState, rating).dueAt);
}

export function StudyExperience({
  initialSnapshot,
}: {
  initialSnapshot: StudySnapshot;
}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [activeTab, setActiveTab] = useState<AppTab>("study");
  const [selectedFavoriteId, setSelectedFavoriteId] = useState<string | null>(
    initialSnapshot.favorites[0]?.id ?? null,
  );
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState<"favorite" | "review" | "prefs" | null>(null);
  const [regeneratingSections, setRegeneratingSections] = useState<
    Record<RefreshableSection, boolean>
  >({
    audio: false,
    image: false,
    analysis: false,
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeAudio = useRef<HTMLAudioElement | null>(null);
  const lastAutoPlayKey = useRef<string | null>(null);

  const studyCard = snapshot.currentCard;
  const favoriteCards = snapshot.favorites;
  const selectedFavoriteCard =
    favoriteCards.find((card) => card.id === selectedFavoriteId) ?? favoriteCards[0] ?? null;
  const activeCard = activeTab === "favorites" ? selectedFavoriteCard : studyCard;
  const activeCardId = activeCard?.id ?? null;
  const activeSentenceAudioUrl = activeCard?.sentenceAudioUrl ?? null;
  const activeIllustrationUrl = activeCard?.illustrationUrl ?? null;
  const activeHasAllAssets = activeCard?.hasAllAssets ?? false;
  const favoriteCount = favoriteCards.length;
  const ratingOptions = studyCard
    ? ([
        { rating: 0 as const, label: "Again", className: "is-again" },
        { rating: 1 as const, label: "Hard", className: "is-hard" },
        { rating: 2 as const, label: "Good", className: "is-good" },
        { rating: 3 as const, label: "Easy", className: "is-easy" },
      ] as const).map((option) => ({
        ...option,
        delay: getRatingDelayLabel(studyCard.reviewState, option.rating),
      }))
    : [];
  const progressPercent =
    snapshot.stats.totalCards > 0
      ? Math.round((snapshot.stats.learned / snapshot.stats.totalCards) * 100)
      : 0;
  const studyQueueCount = snapshot.stats.dueNow + snapshot.stats.newAvailable;

  useEffect(() => {
    if (favoriteCards.length === 0) {
      setSelectedFavoriteId(null);
      return;
    }

    setSelectedFavoriteId((current) =>
      current && favoriteCards.some((card) => card.id === current)
        ? current
        : favoriteCards[0]!.id,
    );
  }, [favoriteCards]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    setRegeneratingSections({
      audio: false,
      image: false,
      analysis: false,
    });
    setFlipped(false);
  }, [activeCardId, activeTab]);

  function setSectionRefreshing(section: RefreshableSection, active: boolean) {
    setRegeneratingSections((current) => ({
      ...current,
      [section]: active,
    }));
  }

  function setMultipleSectionsRefreshing(
    sections: RefreshableSection[],
    active: boolean,
  ) {
    setRegeneratingSections((current) => {
      const next = { ...current };

      for (const section of sections) {
        next[section] = active;
      }

      return next;
    });
  }

  useEffect(() => {
    if (!activeCardId || !activeSentenceAudioUrl || !snapshot.preferences.autoPlayAudio) {
      lastAutoPlayKey.current = null;
      return;
    }

    const autoPlayKey = [
      activeTab,
      activeCardId,
      activeSentenceAudioUrl,
      snapshot.preferences.soundEnabled ? "sound-on" : "sound-off",
    ].join(":");

    if (lastAutoPlayKey.current === autoPlayKey) {
      return;
    }

    lastAutoPlayKey.current = autoPlayKey;
    void playAudioAsset(
      activeSentenceAudioUrl,
      snapshot.preferences.soundEnabled,
      activeAudio,
    );
  }, [
    activeTab,
    activeCardId,
    activeSentenceAudioUrl,
    snapshot.preferences.autoPlayAudio,
    snapshot.preferences.soundEnabled,
  ]);

  useEffect(() => {
    if (!activeCardId || activeHasAllAssets) {
      return;
    }

    let cancelled = false;
    const pendingSections: RefreshableSection[] = [];

    if (!activeSentenceAudioUrl) {
      pendingSections.push("audio");
    }

    if (!activeIllustrationUrl) {
      pendingSections.push("image");
    }

    setMultipleSectionsRefreshing(pendingSections, true);

    void postJson("/api/generate-assets", { cardId: activeCardId })
      .catch((error) => {
        if (!cancelled) {
          setErrorMessage(
            error instanceof Error ? error.message : "Asset generation failed.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setMultipleSectionsRefreshing(pendingSections, false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeCardId,
    activeHasAllAssets,
    activeIllustrationUrl,
    activeSentenceAudioUrl,
  ]);

  useEffect(() => {
    if (!studyCard || activeTab !== "study") {
      return;
    }

    void fetch("/api/prefetch-assets", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        aheadCount: snapshot.prefetchAhead,
        excludeCardId: studyCard.id,
      }),
    }).catch(() => undefined);
  }, [activeTab, studyCard, studyCard?.id, snapshot.prefetchAhead]);

  async function postJson(
    url: string,
    payload: Record<string, boolean | number | string | undefined>,
  ) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data = (await response.json()) as { snapshot?: StudySnapshot; error?: string };

    if (!response.ok || !data.snapshot) {
      throw new Error(data.error ?? "Unexpected server response.");
    }

    setSnapshot(data.snapshot);
    setErrorMessage(null);
    return data.snapshot;
  }

  async function handleAudioRequest() {
    if (!activeCard) {
      return;
    }

    const currentUrl = activeCard.sentenceAudioUrl;

    if (currentUrl) {
      await playAudioAsset(
        currentUrl,
        snapshot.preferences.soundEnabled,
        activeAudio,
      );
      return;
    }

    if (regeneratingSections.audio) {
      return;
    }

    setSectionRefreshing("audio", true);

    try {
      const nextSnapshot = await postJson("/api/generate-assets", {
        cardId: activeCard.id,
        force: true,
        section: "audio",
      });
      const refreshedCard =
        activeTab === "favorites"
          ? nextSnapshot.favorites.find((card) => card.id === activeCard.id) ?? null
          : nextSnapshot.currentCard?.id === activeCard.id
            ? nextSnapshot.currentCard
            : null;
      const refreshedUrl = refreshedCard?.sentenceAudioUrl;

      await playAudioAsset(
        refreshedUrl,
        snapshot.preferences.soundEnabled,
        activeAudio,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Audio generation failed.",
      );
    } finally {
      setSectionRefreshing("audio", false);
    }
  }

  function handleRevealKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    handleReveal();
  }

  function handleReveal() {
    setFlipped((current) => !current);
    playUiTone("flip");
    navigator.vibrate?.(12);
  }

  function handleReview(rating: ReviewRating) {
    if (!studyCard || activeTab !== "study") {
      return;
    }

    setBusy("review");
    startTransition(() => {
      void postJson("/api/review", { cardId: studyCard.id, rating })
        .then(() => {
          setFlipped(false);
          playUiTone(rating === 0 ? "again" : rating === 3 ? "easy" : "good");
          navigator.vibrate?.(rating === 0 ? [18, 22, 18] : [14]);
        })
        .catch((error) => {
          setErrorMessage(error instanceof Error ? error.message : "Review failed.");
        })
        .finally(() => {
          setBusy(null);
        });
    });
  }

  function handleRegenerateSection(section: RefreshableSection) {
    if (!activeCard) {
      return;
    }

    setSectionRefreshing(section, true);
    startTransition(() => {
      void postJson("/api/generate-assets", {
        cardId: activeCard.id,
        force: true,
        section,
      })
        .catch((error) => {
          setErrorMessage(
            error instanceof Error ? error.message : "Section regeneration failed.",
          );
        })
        .finally(() => {
          setSectionRefreshing(section, false);
        });
    });
  }

  function handleFavoriteToggle() {
    if (!activeCard) {
      return;
    }

    setBusy("favorite");
    startTransition(() => {
      void postJson("/api/favorites", { cardId: activeCard.id })
        .then((nextSnapshot) => {
          if (
            activeTab === "favorites" &&
            !nextSnapshot.favorites.some((card) => card.id === activeCard.id)
          ) {
            setSelectedFavoriteId(nextSnapshot.favorites[0]?.id ?? null);
          }
        })
        .catch((error) => {
          setErrorMessage(
            error instanceof Error ? error.message : "Favorite update failed.",
          );
        })
        .finally(() => {
          setBusy(null);
        });
    });
  }

  function updatePreference(
    payload: Partial<StudySnapshot["preferences"]> & { dailyNewLimit?: number },
  ) {
    setBusy("prefs");
    startTransition(() => {
      void postJson("/api/preferences", payload)
        .catch((error) => {
          setErrorMessage(
            error instanceof Error ? error.message : "Preference update failed.",
          );
        })
        .finally(() => {
          setBusy(null);
        });
    });
  }

  return (
    <main className="shell">
      <div className="glow glow-a" />
      <div className="glow glow-b" />
      <header className="top-bar">
        <div className="top-bar-inner">
          <div className="top-bar-row">
            <h1>Neon French Anki</h1>
            <nav className="top-nav" aria-label="Primary views">
              <button
                type="button"
                className={activeTab === "study" ? "top-tab is-active" : "top-tab"}
                onClick={() => setActiveTab("study")}
              >
                <span>Study</span>
                <span className="top-tab-count">{formatInteger(studyQueueCount)}</span>
              </button>
              <button
                type="button"
                className={activeTab === "favorites" ? "top-tab is-active" : "top-tab"}
                onClick={() => setActiveTab("favorites")}
              >
                <span>Favorites</span>
                <span className="top-tab-count">{formatInteger(favoriteCount)}</span>
              </button>
            </nav>
          </div>
        </div>
      </header>
      <section className="app-frame">
        <section className="stats-grid">
          <article className="stat-card">
            <span className="stat-label">Due now</span>
            <strong>{formatInteger(snapshot.stats.dueNow)}</strong>
          </article>
          <article className="stat-card">
            <span className="stat-label">New today</span>
            <strong>{formatInteger(snapshot.stats.newAvailable)}</strong>
          </article>
          <article className="stat-card">
            <span className="stat-label">Learned</span>
            <strong>{formatInteger(snapshot.stats.learned)}</strong>
          </article>
          <article className="stat-card">
            <span className="stat-label">Mastered</span>
            <strong>{formatInteger(snapshot.stats.mastered)}</strong>
          </article>
        </section>

        {errorMessage ? <p className="error-banner">{errorMessage}</p> : null}

        {activeTab === "study" && studyCard ? (
          <>
            <section className="study-board">
              <section className="card-stack">
                <div className={flipped ? "flashcard is-flipped" : "flashcard"}>
                  <div
                    className="flashcard-face flashcard-front"
                    role="button"
                    tabIndex={0}
                    aria-label={`Reveal meaning for ${studyCard.french}`}
                    onClick={handleReveal}
                    onKeyDown={handleRevealKeyDown}
                  >
                    <div className="face-topline">
                      <span className="badge">{studyCard.stage}</span>
                      <span className="badge is-ghost">Top 2,000 foundation</span>
                    </div>
                    <div className="word-block">
                      <button
                        className="text-audio-button word-button"
                        type="button"
                        aria-label={`Read the phrase ${studyCard.exampleFr} in French`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleAudioRequest();
                        }}
                      >
                        <span className="word">{studyCard.french}</span>
                      </button>
                      <button
                        className="text-audio-button sentence-button front-sentence-button"
                        type="button"
                        aria-label={`Read the phrase ${studyCard.exampleFr} in French`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleAudioRequest();
                        }}
                      >
                        <span className="example-fr front-example-fr">
                          {studyCard.exampleFr}
                        </span>
                      </button>
                      <span className="microcopy">
                        Tap the word or phrase to hear the full French sentence. Tap
                        the card background to reveal the meaning.
                      </span>
                    </div>
                  </div>

                  <div className="flashcard-face flashcard-back">
                    <div className="face-topline">
                      <span className="badge is-ghost">English meaning</span>
                      <div className="face-actions">
                        <button
                          className={
                            studyCard.isFavorite
                              ? "link-button emoji-button is-favorite"
                              : "link-button emoji-button"
                          }
                          type="button"
                          onClick={handleFavoriteToggle}
                          disabled={busy !== null}
                          aria-label={
                            studyCard.isFavorite
                              ? `Remove ${studyCard.french} from favorites`
                              : `Add ${studyCard.french} to favorites`
                          }
                        >
                          ⭐
                        </button>
                        <button className="link-button" type="button" onClick={handleReveal}>
                          Flip back
                        </button>
                      </div>
                    </div>
                    <div className="back-copy">
                      <h2>{studyCard.english}</h2>
                      <button
                        className="text-audio-button sentence-button"
                        type="button"
                        aria-label={`Read the sentence ${studyCard.exampleFr} in French`}
                        onClick={() => void handleAudioRequest()}
                      >
                        <span className="example-fr">{studyCard.exampleFr}</span>
                      </button>
                      <p className="example-en">{studyCard.exampleEn}</p>
                      {studyCard.note ? (
                        <p className="note-chip">{studyCard.note}</p>
                      ) : null}
                      {studyCard.phoneticSpelling &&
                      studyCard.wordMeaningsWithNotes.length > 0 ? (
                        <section
                          className={
                            regeneratingSections.analysis
                              ? "phrase-analysis refreshable-section is-refreshing"
                              : "phrase-analysis refreshable-section"
                          }
                          aria-busy={regeneratingSections.analysis}
                          aria-label="Phrase breakdown"
                        >
                        <button
                          className="section-refresh-button"
                          type="button"
                          onClick={() => handleRegenerateSection("analysis")}
                          disabled={regeneratingSections.analysis}
                          aria-label={
                            regeneratingSections.analysis
                              ? "Refreshing phrase breakdown"
                              : "Refresh phrase breakdown"
                          }
                        >
                          <span aria-hidden="true" className="refresh-icon">
                            ↻
                          </span>
                        </button>
                          <div className="phrase-analysis-block">
                            <span className="phrase-analysis-label">Phonetic</span>
                            <p className="phonetic-spelling">
                              {studyCard.phoneticSpelling}
                            </p>
                          </div>
                          <div className="phrase-analysis-block">
                            <span className="phrase-analysis-label">Word by word</span>
                            <ul className="word-meaning-list">
                              {studyCard.wordMeaningsWithNotes.map((item, index) => (
                                <li
                                  key={`${studyCard.id}-${item.word}-${index}`}
                                  className="word-meaning-item"
                                >
                                  <p className="word-meaning-main">
                                    <span className="word-meaning-word">{item.word}</span>
                                    <span className="word-meaning-arrow">{"->"}</span>
                                    <span className="word-meaning-meaning">
                                      {item.meaning}
                                    </span>
                                  </p>
                                  {item.notes ? (
                                    <p className="word-meaning-note">{item.notes}</p>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </section>
                      ) : null}
                    </div>
                    <div className="media-panel">
                      <div
                        className={
                          regeneratingSections.image
                            ? "refreshable-section illustration-section is-refreshing"
                            : "refreshable-section illustration-section"
                        }
                        aria-busy={regeneratingSections.image}
                      >
                        <button
                          className="section-refresh-button"
                          type="button"
                          onClick={() => handleRegenerateSection("image")}
                          disabled={regeneratingSections.image}
                          aria-label={
                            regeneratingSections.image
                              ? "Refreshing illustration"
                              : "Refresh illustration"
                          }
                        >
                          <span aria-hidden="true" className="refresh-icon">
                            ↻
                          </span>
                        </button>
                        <div className="illustration-frame">
                          {studyCard.illustrationUrl ? (
                            <Image
                              alt={`Illustration for ${studyCard.exampleFr}`}
                              className="illustration"
                              src={studyCard.illustrationUrl}
                              width={1280}
                              height={720}
                              sizes="(min-width: 960px) 22rem, (min-width: 840px) 24rem, 100vw"
                            />
                          ) : (
                            <div className="illustration placeholder">
                              <span>Corporate Memphis scene pending</span>
                            </div>
                          )}
                        </div>
                        {regeneratingSections.image ? (
                          <div className="section-loading-badge">Refreshing image...</div>
                        ) : null}
                      </div>
                      <div
                        className={
                          regeneratingSections.audio
                            ? "media-actions audio-actions refreshable-section is-refreshing"
                            : "media-actions audio-actions refreshable-section"
                        }
                        aria-busy={regeneratingSections.audio}
                      >
                        <button
                          className="media-button"
                          type="button"
                          onClick={() => void handleAudioRequest()}
                          disabled={regeneratingSections.audio}
                        >
                          {regeneratingSections.audio ? "Refreshing audio..." : "Play French"}
                        </button>
                        <button
                          className="section-refresh-button"
                          type="button"
                          onClick={() => handleRegenerateSection("audio")}
                          disabled={regeneratingSections.audio}
                          aria-label={
                            regeneratingSections.audio
                              ? "Refreshing audio"
                              : "Refresh audio"
                          }
                        >
                          <span aria-hidden="true" className="refresh-icon">
                            ↻
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <section className="rating-grid">
                {ratingOptions.map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    className={`rating-button ${option.className}`}
                    onClick={() => handleReview(option.rating)}
                    disabled={!flipped || busy !== null}
                  >
                    <span className="rating-delay">{option.delay}</span>
                    <span className="rating-label">{option.label}</span>
                  </button>
                ))}
              </section>
            </section>
          </>
        ) : activeTab === "favorites" ? (
          favoriteCards.length > 0 && activeCard ? (
            <section className="favorites-board">
              <aside className="favorites-sidebar">
                <div className="favorites-sidebar-head">
                  <span className="eyebrow">Saved set</span>
                  <strong>{formatInteger(favoriteCount)} favorites</strong>
                </div>
                <div className="favorites-list" role="list" aria-label="Favorite cards">
                  {favoriteCards.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      className={
                        card.id === activeCard.id
                          ? "favorite-list-item is-active"
                          : "favorite-list-item"
                      }
                      onClick={() => setSelectedFavoriteId(card.id)}
                    >
                      <span className="favorite-list-topline">
                        <span className="favorite-list-word">{card.french}</span>
                        <span className="favorite-list-meaning">{card.english}</span>
                      </span>
                      <span className="favorite-list-example">{card.exampleFr}</span>
                    </button>
                  ))}
                </div>
              </aside>

              <section className="card-stack favorites-card-stack">
                <div className={flipped ? "flashcard is-flipped" : "flashcard"}>
                  <div
                    className="flashcard-face flashcard-front"
                    role="button"
                    tabIndex={0}
                    aria-label={`Reveal meaning for ${activeCard.french}`}
                    onClick={handleReveal}
                    onKeyDown={handleRevealKeyDown}
                  >
                    <div className="face-topline">
                      <span className="badge">{activeCard.stage}</span>
                      <span className="badge is-ghost">Favorite card</span>
                    </div>
                    <div className="word-block">
                      <button
                        className="text-audio-button word-button"
                        type="button"
                        aria-label={`Read the phrase ${activeCard.exampleFr} in French`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleAudioRequest();
                        }}
                      >
                        <span className="word">{activeCard.french}</span>
                      </button>
                      <button
                        className="text-audio-button sentence-button front-sentence-button"
                        type="button"
                        aria-label={`Read the phrase ${activeCard.exampleFr} in French`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleAudioRequest();
                        }}
                      >
                        <span className="example-fr front-example-fr">
                          {activeCard.exampleFr}
                        </span>
                      </button>
                      <span className="microcopy">
                        Tap the word or phrase to hear the full French sentence. Tap
                        the card background to reveal the meaning.
                      </span>
                    </div>
                  </div>

                  <div className="flashcard-face flashcard-back">
                    <div className="face-topline">
                      <span className="badge is-ghost">English meaning</span>
                      <div className="face-actions">
                        <button
                          className={
                            activeCard.isFavorite
                              ? "link-button emoji-button is-favorite"
                              : "link-button emoji-button"
                          }
                          type="button"
                          onClick={handleFavoriteToggle}
                          disabled={busy !== null}
                          aria-label={
                            activeCard.isFavorite
                              ? `Remove ${activeCard.french} from favorites`
                              : `Add ${activeCard.french} to favorites`
                          }
                        >
                          ⭐
                        </button>
                        <button className="link-button" type="button" onClick={handleReveal}>
                          Flip back
                        </button>
                      </div>
                    </div>
                    <div className="back-copy">
                      <h2>{activeCard.english}</h2>
                      <button
                        className="text-audio-button sentence-button"
                        type="button"
                        aria-label={`Read the sentence ${activeCard.exampleFr} in French`}
                        onClick={() => void handleAudioRequest()}
                      >
                        <span className="example-fr">{activeCard.exampleFr}</span>
                      </button>
                      <p className="example-en">{activeCard.exampleEn}</p>
                      {activeCard.note ? (
                        <p className="note-chip">{activeCard.note}</p>
                      ) : null}
                      {activeCard.phoneticSpelling &&
                      activeCard.wordMeaningsWithNotes.length > 0 ? (
                        <section
                          className={
                            regeneratingSections.analysis
                              ? "phrase-analysis refreshable-section is-refreshing"
                              : "phrase-analysis refreshable-section"
                          }
                          aria-busy={regeneratingSections.analysis}
                          aria-label="Phrase breakdown"
                        >
                          <button
                            className="section-refresh-button"
                            type="button"
                            onClick={() => handleRegenerateSection("analysis")}
                            disabled={regeneratingSections.analysis}
                            aria-label={
                              regeneratingSections.analysis
                                ? "Refreshing phrase breakdown"
                                : "Refresh phrase breakdown"
                            }
                          >
                            <span aria-hidden="true" className="refresh-icon">
                              ↻
                            </span>
                          </button>
                          <div className="phrase-analysis-block">
                            <span className="phrase-analysis-label">Phonetic</span>
                            <p className="phonetic-spelling">
                              {activeCard.phoneticSpelling}
                            </p>
                          </div>
                          <div className="phrase-analysis-block">
                            <span className="phrase-analysis-label">Word by word</span>
                            <ul className="word-meaning-list">
                              {activeCard.wordMeaningsWithNotes.map((item, index) => (
                                <li
                                  key={`${activeCard.id}-${item.word}-${index}`}
                                  className="word-meaning-item"
                                >
                                  <p className="word-meaning-main">
                                    <span className="word-meaning-word">{item.word}</span>
                                    <span className="word-meaning-arrow">{"->"}</span>
                                    <span className="word-meaning-meaning">
                                      {item.meaning}
                                    </span>
                                  </p>
                                  {item.notes ? (
                                    <p className="word-meaning-note">{item.notes}</p>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </section>
                      ) : null}
                    </div>
                    <div className="media-panel">
                      <div
                        className={
                          regeneratingSections.image
                            ? "refreshable-section illustration-section is-refreshing"
                            : "refreshable-section illustration-section"
                        }
                        aria-busy={regeneratingSections.image}
                      >
                        <button
                          className="section-refresh-button"
                          type="button"
                          onClick={() => handleRegenerateSection("image")}
                          disabled={regeneratingSections.image}
                          aria-label={
                            regeneratingSections.image
                              ? "Refreshing illustration"
                              : "Refresh illustration"
                          }
                        >
                          <span aria-hidden="true" className="refresh-icon">
                            ↻
                          </span>
                        </button>
                        <div className="illustration-frame">
                          {activeCard.illustrationUrl ? (
                            <Image
                              alt={`Illustration for ${activeCard.exampleFr}`}
                              className="illustration"
                              src={activeCard.illustrationUrl}
                              width={1280}
                              height={720}
                              sizes="(min-width: 960px) 22rem, (min-width: 840px) 24rem, 100vw"
                            />
                          ) : (
                            <div className="illustration placeholder">
                              <span>Corporate Memphis scene pending</span>
                            </div>
                          )}
                        </div>
                        {regeneratingSections.image ? (
                          <div className="section-loading-badge">Refreshing image...</div>
                        ) : null}
                      </div>
                      <div
                        className={
                          regeneratingSections.audio
                            ? "media-actions audio-actions refreshable-section is-refreshing"
                            : "media-actions audio-actions refreshable-section"
                        }
                        aria-busy={regeneratingSections.audio}
                      >
                        <button
                          className="media-button"
                          type="button"
                          onClick={() => void handleAudioRequest()}
                          disabled={regeneratingSections.audio}
                        >
                          {regeneratingSections.audio ? "Refreshing audio..." : "Play French"}
                        </button>
                        <button
                          className="section-refresh-button"
                          type="button"
                          onClick={() => handleRegenerateSection("audio")}
                          disabled={regeneratingSections.audio}
                          aria-label={
                            regeneratingSections.audio
                              ? "Refreshing audio"
                              : "Refresh audio"
                          }
                        >
                          <span aria-hidden="true" className="refresh-icon">
                            ↻
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </section>
          ) : (
            <section className="empty-state">
              <span className="eyebrow">Favorites</span>
              <h2>No favorites yet.</h2>
              <p>
                Star any card from the back of the flashcard and it will show up
                here as a quick-reference set.
              </p>
            </section>
          )
        ) : (
          <section className="empty-state">
            <span className="eyebrow">Queue cleared</span>
            <h2>No card is due right now.</h2>
            <p>
              Your daily queue is empty. Come back when the next interval lands,
              or keep reading and listening so these words keep showing up in real
              French.
            </p>
          </section>
        )}

        <section className="support-grid">
          <section className="control-strip">
            <span className="eyebrow">Study controls</span>
            <div className="pill-group">
              {dailyOptions.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={
                    option === snapshot.preferences.dailyNewLimit
                      ? "pill is-active"
                      : "pill"
                  }
                  onClick={() => updatePreference({ dailyNewLimit: option })}
                  disabled={busy !== null}
                >
                  {option}/day
                </button>
              ))}
            </div>
            <div className="toggle-row">
              <button
                type="button"
                className={snapshot.preferences.soundEnabled ? "toggle is-on" : "toggle"}
                onClick={() =>
                  updatePreference({ soundEnabled: !snapshot.preferences.soundEnabled })
                }
                disabled={busy !== null}
              >
                Sound {snapshot.preferences.soundEnabled ? "On" : "Off"}
              </button>
              <button
                type="button"
                className={snapshot.preferences.autoPlayAudio ? "toggle is-on" : "toggle"}
                onClick={() =>
                  updatePreference({
                    autoPlayAudio: !snapshot.preferences.autoPlayAudio,
                  })
                }
                disabled={busy !== null}
              >
                Auto-play {snapshot.preferences.autoPlayAudio ? "On" : "Off"}
              </button>
            </div>
          </section>

          <section className="progress-panel">
            <div className="progress-head">
              <div>
                <span className="progress-label">Deck coverage</span>
                <strong>{progressPercent}% learned</strong>
              </div>
              <p className="progress-meta">
                {formatInteger(snapshot.stats.reviewsToday)} reviews today
              </p>
            </div>
            <div className="meter">
              <div className="meter-fill" style={{ width: `${progressPercent}%` }} />
            </div>
            <p className="progress-footnote">
              {formatInteger(snapshot.stats.totalCards)} active cards in the deck.
            </p>
          </section>
        </section>
      </section>
    </main>
  );
}
