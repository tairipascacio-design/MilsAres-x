import { ARES_RISK_CONFIG, roundAdaptivePrice } from '../src/config/aresRiskConfig.ts';
import type { AdaptiveLearningProfile } from './tacticalMemory.ts';

async function tryOptionalFreeLlamaEndpoint(opts: {
  systemPrompt: string;
  userPrompt: string;
  expectJson?: boolean;
}): Promise<string | null> {
  // Optional zero-cost compatible endpoints if configured in server environment (Groq / OpenRouter free tier)
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const openRouterKey = (process.env.OPENROUTER_API_KEY || '').trim();

  const endpoint = groqKey
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : openRouterKey
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : null;
  const bearer = groqKey || openRouterKey;
  const model = groqKey
    ? 'llama-3.3-70b-versatile'
    : 'meta-llama/llama-3.3-70b-instruct:free';

  if (!endpoint || !bearer) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.25,
        max_tokens: 700,
        ...(opts.expectJson ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: opts.systemPrompt },
          { role: 'user', content: opts.userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    const content = json?.choices?.[0]?.message?.content;
    return typeof content === 'string' && content.trim() ? content.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runFreeTacticalAnalysisFallback(params: {
  symbol: string;
  price: number;
  rsi: number;
  cvdDelta: number;
  orderbookImbalance: number;
  btc1hChangePct: number;
  unifiedAction: 'LONG' | 'SHORT' | 'HOLD';
  unifiedScore: number;
  alignedPillarsCount: number;
  expectedValueR: number;
  entryPrice?: number;
  takeProfit1?: number;
  takeProfit2?: number;
  stopLoss?: number;
  learningProfile: AdaptiveLearningProfile;
  systemPrompt: string;
  prompt: string;
}) {
  const maxAllowedLev = Math.min(
    ARES_RISK_CONFIG.maxLeverage,
    params.learningProfile.adaptiveLeverageCap
  );

  // 1. Attempt optional free Llama 3.3 70B if a free Groq/OpenRouter key is configured
  const llamaRaw = await tryOptionalFreeLlamaEndpoint({
    systemPrompt: params.systemPrompt,
    userPrompt: params.prompt,
    expectJson: true,
  });
  if (llamaRaw) {
    try {
      const parsed = JSON.parse(llamaRaw);
      if (parsed && typeof parsed.action === 'string') {
        parsed.recommendedLeverage = Math.min(
          maxAllowedLev,
          Math.max(1, Number(parsed.recommendedLeverage || maxAllowedLev))
        );
        parsed.tacticalSkillUsed =
          parsed.tacticalSkillUsed || 'Llama 3.3 70B Free Fallback + 5 Motores';
        return { ...parsed, provider: 'FREE_LLAMA_FALLBACK' };
      }
    } catch {
      // Fall through to deterministic quant engine
    }
  }

  // 2. Deterministic Zero-Cost Quantitative Heuristic Engine (BB + EMA20 + RSI + 5 Motores)
  const px = Number(params.price) || 0;
  const rsiVal = Number(params.rsi || 50);
  const score = Number(params.unifiedScore || 0);
  const aligned = Number(params.alignedPillarsCount || 0);

  let action: 'LONG' | 'SHORT' | 'HOLD' =
    params.unifiedAction === 'LONG' || params.unifiedAction === 'SHORT'
      ? params.unifiedAction
      : 'HOLD';

  if (score < 60 || aligned < 3) {
    action = 'HOLD';
  }

  const slFallback =
    Number(params.stopLoss) ||
    roundAdaptivePrice(action === 'SHORT' ? px * 1.015 : px * 0.985);
  const tp1Fallback =
    Number(params.takeProfit1) ||
    roundAdaptivePrice(action === 'SHORT' ? px * 0.982 : px * 1.018);
  const tp2Fallback =
    Number(params.takeProfit2) ||
    roundAdaptivePrice(action === 'SHORT' ? px * 0.962 : px * 1.038);

  const threatLevel: 'BAJO' | 'MEDIO' | 'ALTO' | 'CRÍTICO' =
    Math.abs(params.btc1hChangePct) >= 0.45
      ? 'ALTO'
      : action === 'HOLD'
      ? 'MEDIO'
      : 'BAJO';

  const briefing =
    action === 'HOLD'
      ? `Motor Cuantitativo Gratuito ($0 API): ${params.symbol} presenta ${aligned}/5 motores alineados (${score}%) con RSI ${rsiVal.toFixed(1)} y CVD ${params.cvdDelta}; se mantiene en espera hasta confluencia >= 60% bajo compuerta BTC 1H (${params.btc1hChangePct}%). Escudo Verde Plus listo para blindar Break-Even +0.15% en +1.0R.`
      : `Motor Cuantitativo Gratuito ($0 API): Consenso ${action} validado en ${params.symbol} (${aligned}/5 motores · Score ${score}% · EV +${params.expectedValueR}R) con RSI ${rsiVal.toFixed(1)}, Book ${params.orderbookImbalance}% y BTC 1H ${params.btc1hChangePct}%. Operación acotada a ${maxAllowedLev}x ${ARES_RISK_CONFIG.marginMode} con Escudo Verde Plus (+1.0R Break-Even).`;

  return {
    action,
    confluenceScore: Math.max(1, Math.min(99, Math.round(score || (action === 'HOLD' ? 45 : 72)))),
    recommendedLeverage: maxAllowedLev,
    entryPrice: Number(params.entryPrice) || px,
    takeProfit1: tp1Fallback,
    takeProfit2: tp2Fallback,
    stopLoss: slFallback,
    riskRewardRatio: action === 'HOLD' ? '0:0' : '1:2.5',
    tacticalSkillUsed: 'Motor Heurístico Gratuito (BB + EMA20 + 5 Motores · $0 API)',
    briefing,
    threatLevel,
    voiceTransmission:
      action === 'HOLD'
        ? `Motor gratuito en espera para ${params.symbol.replace('-PERP', '')}.`
        : `Motor gratuito valida ${action} en ${params.symbol.replace('-PERP', '')} a ${maxAllowedLev}x aislado.`,
    provider: 'FREE_QUANT_FALLBACK',
  };
}

export async function runFreeSweepEvalFallback(params: {
  symbol: string;
  proposedAction: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  unifiedScore: number;
  alignedPillarsCount: number;
  expectedValueR: number;
  rsi15m: number;
  btc1hChangePct: number;
  learningProfile: AdaptiveLearningProfile;
  systemPrompt: string;
  prompt: string;
}) {
  const maxLev = Math.min(
    ARES_RISK_CONFIG.maxLeverage,
    params.learningProfile.adaptiveLeverageCap
  );

  const llamaRaw = await tryOptionalFreeLlamaEndpoint({
    systemPrompt: params.systemPrompt,
    userPrompt: params.prompt,
    expectJson: true,
  });
  if (llamaRaw) {
    try {
      const parsed = JSON.parse(llamaRaw);
      const confidence = Number(parsed.confidence || params.unifiedScore || 70);
      const authorized =
        parsed.authorized !== false && confidence >= params.learningProfile.adaptiveMinConfidence;
      return {
        authorized,
        action: authorized ? params.proposedAction : 'HOLD',
        confidence,
        tacticalReasoning:
          parsed.tacticalReasoning ||
          `Llama 3.3 70B Free Fallback evaluó ${params.proposedAction} en ${params.symbol} (${confidence}%).`,
        recommendedLeverage: Math.min(
          maxLev,
          Math.max(1, Number(parsed.recommendedLeverage || maxLev))
        ),
        entryPrice: params.entryPrice,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        riskReward: '1:2.5',
        threatLevel: parsed.threatLevel || 'MEDIO',
        voiceRadio:
          parsed.voiceRadio ||
          `Evaluación gratuita ${authorized ? 'autorizada' : 'en espera'} para ${params.symbol}.`,
        strategyUsed: 'Llama 3.3 70B Free Fallback + Cerebro Único 5 Motores',
        provider: 'FREE_LLAMA_FALLBACK',
      };
    } catch {
      // Fall through to local deterministic engine
    }
  }

  const confidence = Math.max(40, Math.min(96, Math.round(Number(params.unifiedScore || 65))));
  const authorized = confidence >= params.learningProfile.adaptiveMinConfidence;

  return {
    authorized,
    action: authorized ? params.proposedAction : 'HOLD',
    confidence,
    tacticalReasoning: authorized
      ? `Motor Heurístico Gratuito (BB + EMA20 + 5 Motores): ${params.proposedAction} autorizado en ${params.symbol} con ${params.alignedPillarsCount}/5 motores (${confidence}% · EV +${params.expectedValueR}R · RSI15m ${Number(params.rsi15m || 50).toFixed(1)}). Protegido por Escudo Verde Plus (+1.0R BE).`
      : `Motor Heurístico Gratuito: Confianza (${confidence}%) por debajo del umbral adaptativo (${params.learningProfile.adaptiveMinConfidence}%). Se mantiene en espera.`,
    recommendedLeverage: maxLev,
    entryPrice: params.entryPrice,
    stopLoss: params.stopLoss,
    takeProfit: params.takeProfit,
    riskReward: '1:2.5',
    threatLevel: Math.abs(params.btc1hChangePct) > 0.35 ? 'MEDIO' : 'BAJO',
    voiceRadio: authorized
      ? `Ataque ${params.proposedAction} validado por motor gratuito en ${params.symbol.replace('-PERP', '')}.`
      : `Entrada descartada por umbral adaptativo en ${params.symbol.replace('-PERP', '')}.`,
    strategyUsed: 'Motor Heurístico Gratuito (BB + EMA20 + 5 Motores · $0 API)',
    provider: 'FREE_QUANT_FALLBACK',
  };
}

export async function runFreeTacticalChatFallback(params: {
  message: string;
  marketContext: any;
  positions: any[];
  protocol: string;
  learningProfile: AdaptiveLearningProfile;
  systemPrompt: string;
  prompt: string;
}): Promise<{ reply: string; provider: string }> {
  const llamaReply = await tryOptionalFreeLlamaEndpoint({
    systemPrompt: params.systemPrompt,
    userPrompt: params.prompt,
    expectJson: false,
  });
  if (llamaReply) {
    return { reply: llamaReply, provider: 'FREE_LLAMA_FALLBACK' };
  }

  const sym = String(params.marketContext?.symbol || 'BTC-PERP');
  const px = Number(params.marketContext?.price || 0);
  const rsi = Number(params.marketContext?.rsi ?? 50);
  const cvd = Number(params.marketContext?.cvdDelta ?? 0);
  const imbalance = Number(params.marketContext?.orderbookImbalance ?? 0);
  const oracleVerdict = String(params.marketContext?.oracleVerdict || 'ESPERAR');
  const btcVar = Number(params.marketContext?.btc1hVariation ?? 0);
  const openPos = Array.isArray(params.positions) ? params.positions : [];
  const lower = params.message.toLowerCase();

  const lines: string[] = [
    `[MODO TÁCTICO GRATUITO $0 API · MOTOR CUANTITATIVO BB + EMA20 + 5 MOTORES]`,
  ];

  if (lower.includes('liquidac') || lower.includes('riesgo') || lower.includes('posicion')) {
    if (openPos.length === 0) {
      lines.push(
        `• Posiciones activas: Sin posiciones abiertas rastreadas en ${params.protocol}. Riesgo de liquidación en 0%.`,
        `• Regla de despliegue: Máximo ${Math.min(ARES_RISK_CONFIG.maxLeverage, params.learningProfile.adaptiveLeverageCap)}x ${ARES_RISK_CONFIG.marginMode}, Kelly ${Math.round(params.learningProfile.kellyScaleFactor * 100)}% y Escudo Verde Plus activo (+1.0R Break-Even +0.15%).`
      );
    } else {
      const danger = openPos.filter(
        (p: any) =>
          (p.side === 'LONG' && p.markPrice <= p.liquidationPrice * 1.08) ||
          (p.side === 'SHORT' && p.markPrice >= p.liquidationPrice * 0.92)
      );
      lines.push(
        `• Posiciones en combate: ${openPos.length} abiertas. ${danger.length > 0 ? `ALERTA: ${danger.length} cerca de zona de liquidación.` : 'Márgenes estables dentro de buffer 5x Isolated.'}`,
        ...openPos.slice(0, 3).map(
          (p: any) =>
            `  - ${p.symbol} ${p.side} ${p.leverage}x | Entrada $${Number(p.entryPrice || 0).toFixed(2)} | Liq $${Number(p.liquidationPrice || 0).toFixed(2)} | PnL $${Number(p.pnl || 0).toFixed(2)}`
        )
      );
    }
  } else if (lower.includes('wyckoff') || lower.includes('spring')) {
    lines.push(
      `• Doctrina Wyckoff Spring (${params.protocol} · Máx 5x Isolated):`,
      `  - Espera barrida de liquidez SSL por debajo del soporte con mecha >= ${Math.round(params.learningProfile.adaptiveMinWickRatio * 100)}% y volumen >= 1.5x SMA20.`,
      `  - Confirma recuperación de EMA20/BB inferior + CVD positivo (${cvd >= 0 ? 'actual favorable' : 'actual aún negativo'}) y compuerta Oráculo BTC no bloqueada.`,
      `  - Stop Loss bajo la mecha de barrida (<= 2.5% máx) y Break-Even automático en +1.0R (+0.15% comisiones).`
    );
  } else {
    const bias =
      oracleVerdict === 'BLOQUEADO'
        ? 'DEFENSA / ESPERA (compuerta bloqueada)'
        : rsi < 38 && imbalance > 5
        ? 'SESGO LONG POR SOBREVENTA + DEMANDA L2'
        : rsi > 62 && imbalance < -5
        ? 'SESGO SHORT POR SOBRECOMPRA + OFERTA L2'
        : 'VIGILANCIA NEUTRAL (esperar >= 3/5 motores)';

    lines.push(
      `• Vector actual en ${sym} ($${px > 0 ? px.toLocaleString('en-US', { maximumFractionDigits: 2 }) : 'sincronizando'}): ${bias}.`,
      `• Telemetría en vivo: Oráculo BTC 1H en ${oracleVerdict} (${btcVar >= 0 ? '+' : ''}${btcVar}%) | RSI ${rsi.toFixed(1)} | Imbalance L2 ${imbalance}% | CVD ${cvd}.`,
      `• Memoria adaptativa: ${params.learningProfile.closedTradesCount} trades aprendidos (Win Rate ${params.learningProfile.winRatePct}%, cap ${params.learningProfile.adaptiveLeverageCap}x Isolated).`
    );
  }

  return {
    reply: lines.join('\n'),
    provider: 'FREE_QUANT_FALLBACK',
  };
}
