/*
 * audio.js — tiny synthesized UI sounds.
 * No samples, no network: just short Web Audio envelopes.
 */
(function (root) {
  'use strict';

  let ctx = null;
  let master = null;
  let enabled = true;

  function init() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      return;
    }
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.28;
      master.connect(ctx.destination);
    } catch (err) {
      ctx = null;
      master = null;
    }
  }

  function setEnabled(value) {
    enabled = !!value;
  }

  function ready() {
    return !!ctx;
  }

  function tone(freq, duration, type, volume, delay) {
    if (!ctx || !master) return;
    const start = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'triangle';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.01);
  }

  function noise(duration, volume, centerFreq, delay) {
    if (!ctx || !master) return;
    const start = ctx.currentTime + (delay || 0);
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    src.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = centerFreq || 1700;
    filter.Q.value = 0.8;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(start);
  }

  function tap() {
    if (!enabled) return;
    init();
    tone(1250, 0.025, 'triangle', 0.035);
  }

  function deal() {
    if (!enabled) return;
    init();
    noise(0.035, 0.055, 1900);
    tone(780, 0.018, 'square', 0.025, 0.005);
    noise(0.03, 0.04, 2400, 0.045);
  }

  function bet() {
    if (!enabled) return;
    init();
    tone(1180, 0.028, 'triangle', 0.06);
    tone(1620, 0.032, 'triangle', 0.05, 0.045);
    noise(0.025, 0.035, 3000, 0.015);
  }

  root.Sound = {
    init: init,
    ready: ready,
    setEnabled: setEnabled,
    tap: tap,
    deal: deal,
    bet: bet
  };
})(window);
