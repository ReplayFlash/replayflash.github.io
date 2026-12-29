// @ts-check

/**
 * Rotação em graus no sentido horário (cw). É a mesma convenção do mp4-muxer e do tkhd lido pelo remux.
 * @typedef {0 | 90 | 180 | 270} Rotation
 */

/**
 * Gravidade (m/s²) nos eixos do aparelho: x para a direita da tela, y para o topo, z para fora da tela.
 * Segue a força de suporte do acelerômetro: em pé, parado, y vale +9,8 (convenção da spec e do Android).
 * @typedef {{ x: number, y: number, z: number }} Gravity
 */

/**
 * Forma do DeviceOrientationEvent/DeviceMotionEvent que pede permissão no iOS 13+.
 * @typedef {{ requestPermission?: () => Promise<string> }} PermissionHolder
 */

const GRAVITY = 9.81;
const MIN_HORIZONTAL = 1;
const LEAVE_DEG = 55;
const ENTER_DEG = 35;
const FALLBACK_AFTER_MS = 1000;

/**
 * @param {number} angle
 * @returns {number} ângulo em [0, 360)
 */
function normalizeDegrees(angle) {
    return ((angle % 360) + 360) % 360;
}

/**
 * @param {number} a
 * @param {number} b
 * @returns {number} menor distância entre dois ângulos, em [0, 180]
 */
function angularDistance(a, b) {
    const difference = normalizeDegrees(a - b);
    return Math.min(difference, 360 - difference);
}

/**
 * Quadrante (0, 90, 180 ou 270) mais próximo do ângulo.
 * @param {number} angle
 * @returns {Rotation}
 */
function nearestQuarter(angle) {
    return /** @type {Rotation} */ ((Math.round(normalizeDegrees(angle) / 90) % 4) * 90);
}

/**
 * Ângulo físico (cw) do aparelho: em pé vale 0, topo para a direita vale 90, de cabeça para baixo vale 180.
 * @param {Gravity} gravity
 * @returns {number}
 */
function physicalAngle(gravity) {
    return normalizeDegrees(-Math.atan2(gravity.x, gravity.y) * 180 / Math.PI);
}

/**
 * Gravidade a partir de beta (frente/trás) e gamma (esquerda/direita) do deviceorientation, pela rotação ZXY da spec.
 * O vetor "para cima" no aparelho é (-cos β · sen γ, sen β, cos β · cos γ); o acelerômetro lê +g nessa direção.
 * Convenção conferida: β=90, γ=0 (em pé) → 0; γ=+90 (borda direita para baixo) → 90; β=-90 (de cabeça para baixo) → 180.
 * Por ser um vetor, não depende do ramo de β: β saltando para ±180 não muda o resultado; perto de γ=±90 o aparelho
 * está deitado e o vetor só fica no plano da tela, então a leitura é descartada por isUpright.
 * @param {number} beta
 * @param {number} gamma
 * @returns {Gravity}
 */
function gravityFromAngles(beta, gamma) {
    const betaRad = beta * Math.PI / 180;
    const gammaRad = gamma * Math.PI / 180;
    return {
        x: -GRAVITY * Math.cos(betaRad) * Math.sin(gammaRad),
        y: GRAVITY * Math.sin(betaRad),
        z: GRAVITY * Math.cos(betaRad) * Math.cos(gammaRad)
    };
}

/**
 * Leitura útil: o aparelho não está quase deitado (z dominante) e a gravidade está no plano da tela.
 * @param {Gravity} gravity
 * @returns {boolean}
 */
function isUpright(gravity) {
    const horizontal = Math.hypot(gravity.x, gravity.y);
    return horizontal >= MIN_HORIZONTAL && Math.abs(gravity.z) <= horizontal;
}

/**
 * Classificação pura de beta/gamma (para teste): quadrante físico (cw) ou null quando o aparelho está quase deitado.
 * @param {number} beta
 * @param {number} gamma
 * @returns {Rotation | null}
 */
export function classifyFromAngles(beta, gamma) {
    const gravity = gravityFromAngles(beta, gamma);
    return isUpright(gravity) ? nearestQuarter(physicalAngle(gravity)) : null;
}

/**
 * Histerese: só troca de orientação quando o aparelho saiu 55° da atual e está a até 35° da nova.
 * @param {Rotation} current
 * @param {number} physical
 * @returns {Rotation}
 */
function settleQuarter(current, physical) {
    const candidate = nearestQuarter(physical);
    const left = angularDistance(physical, current) >= LEAVE_DEG;
    const settled = angularDistance(physical, candidate) <= ENTER_DEG;
    return left && settled ? candidate : current;
}

/**
 * Orientação atual da interface (cw). A API dá o ângulo no sentido anti-horário, então inverte.
 * Usa screen.orientation e, sem ela, window.orientation (iOS antigo).
 * @returns {Rotation}
 */
function interfaceQuarter() {
    const screenAngle = globalThis.screen?.orientation?.angle;
    const legacyAngle = /** @type {unknown} */ (Reflect.get(globalThis, "orientation"));
    const counterClockwise = typeof screenAngle === "number" ? screenAngle : typeof legacyAngle === "number" ? legacyAngle : 0;
    return nearestQuarter(-counterClockwise);
}

/**
 * iOS/iPadOS entrega accelerationIncludingGravity com o sinal de x e y invertido (em pé, y ≈ -9,8), ao contrário
 * da spec e do Android. Só o fallback de devicemotion precisa disso.
 * @returns {number} -1 em iOS/iPadOS, 1 nos outros
 */
function accelerationSign() {
    const nav = globalThis.navigator;
    if (!nav) {
        return 1;
    }
    const apple = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
    return apple ? -1 : 1;
}

/**
 * Pede a permissão de uma API (DeviceOrientationEvent ou DeviceMotionEvent). Sem o pedido (Android, desktop), resolve true.
 * Nunca rejeita: falha vira false.
 * @param {PermissionHolder | undefined} holder
 * @returns {Promise<boolean>}
 */
function requestOne(holder) {
    if (typeof holder?.requestPermission !== "function") {
        return Promise.resolve(true);
    }
    try {
        return holder.requestPermission().then((state) => state === "granted", () => false);
    } catch {
        return Promise.resolve(false);
    }
}

/**
 * Pede permissão de movimento no iOS 13+. Chama DeviceOrientationEvent e DeviceMotionEvent no mesmo tick (síncrono no gesto,
 * sem await entre elas). Vale se qualquer uma for concedida.
 * @returns {Promise<boolean>}
 */
function requestMotionPermission() {
    const orientation = /** @type {PermissionHolder | undefined} */ (globalThis.DeviceOrientationEvent);
    const motion = /** @type {PermissionHolder | undefined} */ (globalThis.DeviceMotionEvent);
    const requests = [requestOne(orientation), requestOne(motion)];
    return Promise.all(requests).then((granted) => granted.some(Boolean));
}

/**
 * Sensor de orientação física do aparelho.
 *
 * Convenção (graus cw, como o mp4-muxer). `getRotation()` é a rotação que o vídeo precisa ganhar para ficar em pé:
 *   rotação = orientação física - orientação da interface (ambas em cw).
 * Tabela (física = o aparelho girado; interface = screen.orientation.angle invertido):
 *   - trava ligada, topo à direita (físico 90, interface 0): 90
 *   - trava ligada, topo à esquerda (físico 270, interface 0): 270
 *   - interface acompanhou o aparelho (físico = interface): 0
 *   - trava ligada, de cabeça para baixo (físico 180, interface 0): 180
 * Sem sensor, sem permissão ou sem leitura válida: 0.
 *
 * Fonte principal: deviceorientation (beta/gamma), igual em iOS e Android. Se ele não entregar ângulos
 * não nulos em ~1 s (ou não existir), usa devicemotion, invertendo x e y no iOS/iPadOS.
 * @returns {{ requestPermission(): Promise<boolean>, start(): void, stop(): void, getRotation(): Rotation }}
 */
export function createOrientationSensor() {
    let physical = /** @type {Rotation} */ (0);
    let listening = false;
    let hasReading = false;
    let orientationSeen = false;
    let motionFallback = false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let fallbackTimer;

    /**
     * @param {Gravity} gravity
     * @returns {void}
     */
    function accept(gravity) {
        if (!isUpright(gravity)) {
            return;
        }
        physical = settleQuarter(physical, physicalAngle(gravity));
        hasReading = true;
    }

    /**
     * @param {DeviceOrientationEvent} event
     * @returns {void}
     */
    function onOrientation(event) {
        if (event.beta === null || event.gamma === null) {
            return;
        }
        orientationSeen = true;
        accept(gravityFromAngles(event.beta, event.gamma));
    }

    /**
     * @param {DeviceMotionEvent} event
     * @returns {void}
     */
    function onMotion(event) {
        const acceleration = event.accelerationIncludingGravity;
        if (!motionFallback || orientationSeen || !acceleration || acceleration.x === null || acceleration.y === null || acceleration.z === null) {
            return;
        }
        const sign = accelerationSign();
        accept({ x: sign * acceleration.x, y: sign * acceleration.y, z: acceleration.z });
    }

    /**
     * Sem deviceorientation útil em ~1 s, liga o devicemotion.
     * @returns {void}
     */
    function engageMotionFallback() {
        fallbackTimer = undefined;
        if (!listening || orientationSeen || typeof globalThis.DeviceMotionEvent !== "function") {
            return;
        }
        motionFallback = true;
        globalThis.addEventListener("devicemotion", onMotion);
    }

    /**
     * @returns {void}
     */
    function start() {
        if (listening) {
            return;
        }
        listening = true;
        hasReading = false;
        orientationSeen = false;
        motionFallback = false;
        if (typeof globalThis.DeviceOrientationEvent === "function") {
            globalThis.addEventListener("deviceorientation", onOrientation);
            fallbackTimer = setTimeout(engageMotionFallback, FALLBACK_AFTER_MS);
        } else {
            engageMotionFallback();
        }
    }

    /**
     * @returns {void}
     */
    function stop() {
        globalThis.removeEventListener("deviceorientation", onOrientation);
        globalThis.removeEventListener("devicemotion", onMotion);
        clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
        listening = false;
        hasReading = false;
        orientationSeen = false;
        motionFallback = false;
    }

    /**
     * @returns {Rotation}
     */
    function getRotation() {
        if (!listening || !hasReading) {
            return 0;
        }
        return /** @type {Rotation} */ (normalizeDegrees(physical - interfaceQuarter()));
    }

    return { requestPermission: requestMotionPermission, start, stop, getRotation };
}

/**
 * Dimensões do quadro depois da rotação: 90 e 270 trocam largura e altura.
 * @param {number} width
 * @param {number} height
 * @param {Rotation} rotation
 * @returns {{ width: number, height: number }}
 */
export function orientedSize(width, height, rotation) {
    return rotation % 180 === 0 ? { width, height } : { width: height, height: width };
}

/**
 * Desenha girado. O canvas já deve ter o tamanho de orientedSize; `draw` pinta um retângulo width x height na origem.
 * @param {CanvasRenderingContext2D} context
 * @param {number} width largura do conteúdo antes de girar
 * @param {number} height altura do conteúdo antes de girar
 * @param {Rotation} rotation
 * @param {() => void} draw
 * @returns {void}
 */
export function drawRotated(context, width, height, rotation, draw) {
    const size = orientedSize(width, height, rotation);
    context.save();
    context.translate(size.width / 2, size.height / 2);
    context.rotate(rotation * Math.PI / 180);
    context.translate(-width / 2, -height / 2);
    draw();
    context.restore();
}
