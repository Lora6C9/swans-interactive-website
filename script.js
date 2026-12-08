import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/vision_bundle.mjs";

const cameraButton = document.querySelector("#camera-button");
const camera = document.querySelector("#camera");
const handsLayer = document.querySelector("#hands");
const ducksLayer = document.querySelector("#ducks");
const scene = document.querySelector(".scene");
const FISH_FRAME_DURATION = 100;
const FISH_IMAGE_WIDTH = 2752;
const FISH_IMAGE_HEIGHT = 2064;
const FISH_FRAMES_FORWARD = [0, 1, 2, 3, 4, 5, 6];
const FISH_FRAMES_REVERSE = [6, 5, 4, 3, 2, 1, 0];
const MIDDLE_FISH_FRAMES_ON_FIST = [6, 5, 4, 3, 2, 1];
const MIDDLE_FISH_FRAMES_ON_RELEASE = [1, 2, 3, 4, 5, 6, 0];
// Frame 0 uses the wave centerline; frames 1-6 use each drawing's bottom-center.
const FISH_CONNECTION_ANCHORS = {
  Left: [
    [1463, 1039], [1463, 1007], [1520.5, 1069], [1415.5, 1075],
    [1399, 1068], [1460, 1206], [1431, 1154],
  ],
  Middle: [
    [1397, 1108], [1411, 1116], [1392, 1073], [1446, 1127],
    [1412, 1000], [1415.5, 1047], [1426.5, 964],
  ],
  Right: [
    [1448, 1010], [1413, 1055], [1464, 1032], [1413, 1095],
    [1393.5, 1061], [1435, 1072], [1357, 1102],
  ],
};
const DUCK_SPRITES = [
  {
    id: "duck-1",
    source: "assests/Duck1.PNG",
    eatingSource: "assests/Duck_Eating1.PNG",
    crop: { left: 1265, top: 893, width: 245, height: 291 },
    eatingCrop: { left: 1253, top: 759, width: 245, height: 291 },
    edge: "top",
    target: { x: 0.16, y: 0.32 },
  },
  {
    id: "duck-2",
    source: "assests/Duck2.PNG",
    eatingSource: "assests/Duck_Eating2.PNG",
    crop: { left: 1126, top: 729, width: 652, height: 244 },
    eatingCrop: { left: 1068, top: 810, width: 660, height: 227 },
    edge: "left",
    target: { x: 0.43, y: 0.27 },
  },
  {
    id: "duck-3",
    source: "assests/Duck3.PNG",
    eatingSource: "assests/Duck_Eating3.PNG",
    crop: { left: 1360, top: 618, width: 157, height: 335 },
    eatingCrop: { left: 1386, top: 751, width: 149, height: 328 },
    edge: "right",
    target: { x: 0.89, y: 0.32 },
  },
];
const HAND_ALPHA_BOUNDS = {
  "assests/RightHand.PNG": [1172 / 2752, 515 / 2064, 1656 / 2752, 1563 / 2064],
  "assests/Fingerless_RightHand.PNG": [1248 / 2752, 540 / 2064, 1732 / 2752, 1581 / 2064],
  "assests/LeftHand.PNG": [1002 / 2752, 598 / 2064, 1788 / 2752, 1608 / 2064],
};
const fishAnimations = {
  left: createFishAnimation("left", "Left", 6),
  middle: createFishAnimation(
    "middle",
    "Middle",
    1,
    MIDDLE_FISH_FRAMES_ON_FIST,
    MIDDLE_FISH_FRAMES_ON_RELEASE,
  ),
  right: createFishAnimation("right", "Right", 6),
};
const swans = {
  left: document.querySelector("#left-swan"),
  middle: document.querySelector("#middle-swan"),
  right: document.querySelector("#right-swan"),
};
const defaultSwanImages = {
  left: "assests/Left_Swan.PNG",
  middle: "assests/Middle_Swan.PNG",
  right: "assests/Right_Swan.PNG",
};
const eatingSwanImages = {
  left: "assests/leftSwan_Eating.PNG",
  middle: "assests/MiddleSwan_Eating.PNG",
  right: "assests/RightSwan_Eating.PNG",
};
const FINGERLESS_TRIGGER_COUNT = 6;
const FEEDING_DURATION = 10_000;

let handLandmarker;
let cameraStream;
let animationFrame;
let contactMode = null;
let interactionTimeout;
let fingerlessFlashTimeout;
let duckEatingTimeout;
let lastFrameTime = -1;
let angrySwanTriggerCount = 0;
let fingerlessEffectsTriggered = false;
const handElements = new Map();
const fistStates = new Map();
const duckElements = new Map();
let duckSpawnToken = 0;
let duckSpawnPending = false;
let duckEatingContactActive = false;

function createFishAnimation(
  side,
  assetPrefix,
  holdFrame,
  framesOnFist = FISH_FRAMES_FORWARD,
  framesOnRelease = FISH_FRAMES_REVERSE,
) {
  const frames = Array.from({ length: 7 }, (_, index) => {
    const frame = new Image();
    frame.src = `assests/${assetPrefix}_Fish${index || ""}.PNG`;
    return frame;
  });

  return {
    base: document.querySelector(`#${side}-fish`),
    frame: document.querySelector(`#${side}-fish-frame`),
    frames,
    connectionAnchors: FISH_CONNECTION_ANCHORS[assetPrefix],
    holdFrame,
    framesOnFist,
    framesOnRelease,
    timeout: undefined,
    sequenceId: 0,
    currentFrame: 0,
  };
}

function flashScreenRed() {
  window.clearTimeout(fingerlessFlashTimeout);
  scene.classList.add("is-flashing");
  scene.classList.add("is-action-blurred");
  fingerlessFlashTimeout = window.setTimeout(() => {
    stopScreenFlash();
  }, 2_000);
}

function stopScreenFlash() {
  window.clearTimeout(fingerlessFlashTimeout);
  fingerlessFlashTimeout = undefined;
  scene.classList.remove("is-flashing");
  if (!scene.classList.contains("is-shaking")) {
    scene.classList.remove("is-action-blurred");
  }
}

function setFishFrame(fish, frameIndex) {
  fish.currentFrame = frameIndex;
  if (frameIndex === 0) {
    fish.frame.classList.remove("is-visible");
    return;
  }

  fish.frame.src = fish.frames[frameIndex].src;
  alignFishFrame(fish);
  fish.frame.classList.add("is-visible");
}

function alignFishFrame(fish) {
  if (fish.currentFrame === 0) return;

  const [baseX, baseY] = fish.connectionAnchors[0];
  const [frameX, frameY] = fish.connectionAnchors[fish.currentFrame];
  const scale = Math.max(
    scene.clientWidth / FISH_IMAGE_WIDTH,
    scene.clientHeight / FISH_IMAGE_HEIGHT,
  );
  const offsetX = (baseX - frameX) * scale;
  const offsetY = (baseY - frameY) * scale;
  fish.frame.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
}

window.addEventListener("resize", () => {
  for (const fish of Object.values(fishAnimations)) {
    alignFishFrame(fish);
  }
  const sceneBounds = scene.getBoundingClientRect();
  for (const { element, definition } of duckElements.values()) {
    if (!element.classList.contains("is-swimming-away")) {
      positionDuck(element, definition, sceneBounds);
    }
  }
});

function playFishFrames(fish, frameIndexes, onComplete) {
  window.clearTimeout(fish.timeout);
  const sequenceId = ++fish.sequenceId;
  let framePosition = 0;

  const showNextFrame = () => {
    if (sequenceId !== fish.sequenceId) return;
    if (framePosition === frameIndexes.length) {
      fish.timeout = undefined;
      onComplete();
      return;
    }

    setFishFrame(fish, frameIndexes[framePosition]);
    framePosition += 1;
    fish.timeout = window.setTimeout(showNextFrame, FISH_FRAME_DURATION);
  };

  showNextFrame();
}

function updateFish(fish, isRightFist) {
  fish.base.classList.add("is-visible");

  if (isRightFist) {
    playFishFrames(fish, fish.framesOnFist, () => setFishFrame(fish, fish.holdFrame));
    return;
  }

  playFishFrames(fish, fish.framesOnRelease, () => {
    fish.frame.classList.remove("is-visible");
    fish.base.classList.remove("is-visible");
  });
}

function updateFishAnimations(isRightFist) {
  for (const fish of Object.values(fishAnimations)) {
    updateFish(fish, isRightFist);
  }
}

function resetFishAnimation(fish) {
  window.clearTimeout(fish.timeout);
  fish.timeout = undefined;
  fish.sequenceId += 1;
  fish.currentFrame = 0;
  fish.frame.style.transform = "";
  fish.frame.classList.remove("is-visible");
  fish.base.classList.remove("is-visible");
}

function positionDuck(duck, definition, sceneBounds) {
  const scale = Math.max(
    sceneBounds.width / FISH_IMAGE_WIDTH,
    sceneBounds.height / FISH_IMAGE_HEIGHT,
  ) * 0.72;
  const width = definition.crop.width * scale;
  const height = definition.crop.height * scale;
  duck.style.width = `${width}px`;
  duck.style.height = `${height}px`;
  duck.style.left = `${sceneBounds.width * definition.target.x - width / 2}px`;
  duck.style.top = `${sceneBounds.height * definition.target.y - height / 2}px`;
}

function drawDuckSprite(duck, isEating) {
  const image = isEating ? duck.eatingImage : duck.baseImage;
  const crop = isEating ? duck.definition.eatingCrop : duck.definition.crop;
  duck.context.clearRect(0, 0, duck.sprite.width, duck.sprite.height);
  duck.context.drawImage(
    image,
    crop.left,
    crop.top,
    crop.width,
    crop.height,
    0,
    0,
    duck.sprite.width,
    duck.sprite.height,
  );
}

async function createDuckElement(definition, sceneBounds) {
  const baseImage = new Image();
  baseImage.src = definition.source;
  const eatingImage = new Image();
  eatingImage.src = definition.eatingSource;
  await Promise.all([baseImage.decode(), eatingImage.decode()]);

  const element = document.createElement("div");
  const sprite = document.createElement("canvas");
  sprite.className = "duck__sprite";
  sprite.width = definition.crop.width;
  sprite.height = definition.crop.height;
  const context = sprite.getContext("2d");
  if (!context) throw new Error("Unable to create duck sprite canvas.");

  const duck = { element, sprite, context, definition, baseImage, eatingImage };
  drawDuckSprite(duck, false);
  element.className = `duck duck--from-${definition.edge}`;
  element.dataset.duckId = definition.id;
  element.append(sprite);
  positionDuck(element, definition, sceneBounds);
  element.addEventListener("animationend", (event) => {
    if (event.animationName.startsWith("duck-enter-")) {
      if (!element.classList.contains("is-swimming-away")) {
        element.classList.add("is-floating");
      }
      return;
    }

    if (event.animationName.startsWith("duck-swim-away-")) {
      duckElements.delete(definition.id);
      element.remove();
    }
  });
  return duck;
}

async function spawnDucks() {
  if (duckElements.size > 0 || duckSpawnPending) return;

  duckSpawnPending = true;
  const spawnToken = ++duckSpawnToken;
  try {
    const sceneBounds = scene.getBoundingClientRect();
    const sprites = await Promise.all(
      DUCK_SPRITES.map((definition) => createDuckElement(definition, sceneBounds)),
    );
    if (spawnToken !== duckSpawnToken || !cameraStream) return;

    DUCK_SPRITES.forEach((definition, index) => {
      const duck = sprites[index];
      duckElements.set(definition.id, duck);
      ducksLayer.append(duck.element);
    });
  } finally {
    if (spawnToken === duckSpawnToken) duckSpawnPending = false;
  }
}

function swimDuckAway(duck) {
  if (duck.classList.contains("is-swimming-away")) return;

  const currentTransform = getComputedStyle(duck).transform;
  duck.style.setProperty(
    "--duck-start-transform",
    currentTransform === "none" ? "translate(0, 0)" : currentTransform,
  );
  duck.classList.remove("is-floating");
  duck.classList.add("is-swimming-away");
}

function startDuckEating() {
  if (duckEatingTimeout !== undefined) return;

  const ducksBeingFed = [...duckElements.values()].filter(
    ({ element }) => !element.classList.contains("is-swimming-away"),
  );
  if (ducksBeingFed.length === 0) return;

  for (const duck of ducksBeingFed) {
    drawDuckSprite(duck, true);
    duck.element.classList.add("is-eating");
  }
  duckEatingTimeout = window.setTimeout(clearDuckEating, FEEDING_DURATION);
}

function clearDuckEating() {
  window.clearTimeout(duckEatingTimeout);
  duckEatingTimeout = undefined;

  for (const duck of duckElements.values()) {
    if (!duck.element.classList.contains("is-eating")) continue;
    drawDuckSprite(duck, false);
    duck.element.classList.remove("is-eating");
  }
}

function boundsOverlap(first, second) {
  return first.left < second.right
    && first.right > second.left
    && first.top < second.bottom
    && first.bottom > second.top;
}

function getHandDrawingBounds(hand, element) {
  if (!element.naturalWidth) return null;

  const imagePath = element.getAttribute("src");
  const alphaBounds = HAND_ALPHA_BOUNDS[imagePath];
  if (!alphaBounds) throw new Error(`Missing touch bounds for ${imagePath}.`);

  const sceneBounds = scene.getBoundingClientRect();
  const renderedHeight = hand.handWidth * element.naturalHeight / element.naturalWidth;
  const localLeft = (alphaBounds[0] - 0.5) * hand.handWidth;
  const localTop = (alphaBounds[1] - 0.5) * renderedHeight;
  const localRight = (alphaBounds[2] - 0.5) * hand.handWidth;
  const localBottom = (alphaBounds[3] - 0.5) * renderedHeight;
  const angle = hand.angle * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const centerX = sceneBounds.left + hand.position.x;
  const centerY = sceneBounds.top + hand.position.y;
  const corners = [
    [localLeft, localTop],
    [localRight, localTop],
    [localRight, localBottom],
    [localLeft, localBottom],
  ].map(([x, y]) => ({
    x: centerX + x * cos - y * sin,
    y: centerY + x * sin + y * cos,
  }));
  return {
    left: Math.min(...corners.map((point) => point.x)),
    right: Math.max(...corners.map((point) => point.x)),
    top: Math.min(...corners.map((point) => point.y)),
    bottom: Math.max(...corners.map((point) => point.y)),
  };
}

function updateDuckTouches(leftHand, rightHand) {
  const leftHandElement = handElements.get("left");
  let leftHandTouchesDuck = false;
  if (leftHand && !leftHand.isFist && leftHandElement) {
    const leftHandBounds = getHandDrawingBounds(leftHand, leftHandElement);
    leftHandTouchesDuck = leftHandBounds
      && [...duckElements.values()].some(({ element }) => (
        !element.classList.contains("is-swimming-away")
        && boundsOverlap(leftHandBounds, element.getBoundingClientRect())
      ));
  }
  if (leftHandTouchesDuck && !duckEatingContactActive) startDuckEating();
  duckEatingContactActive = Boolean(leftHandTouchesDuck);

  if (!rightHand || rightHand.isFist) return;
  const rightHandElement = handElements.get("right");
  if (!rightHandElement) return;

  const rightHandBounds = getHandDrawingBounds(rightHand, rightHandElement);
  if (!rightHandBounds) return;
  for (const { element } of duckElements.values()) {
    if (boundsOverlap(rightHandBounds, element.getBoundingClientRect())) {
      swimDuckAway(element);
    }
  }
}

function getHandIsFist(landmarks, wasFist = false) {
  const wrist = landmarks[0];
  const fingerPairs = [[8, 5], [12, 9], [16, 13], [20, 17]];
  const curledFingers = fingerPairs.filter(([tip, base]) => {
    const tipDistance = Math.hypot(
      landmarks[tip].x - wrist.x,
      landmarks[tip].y - wrist.y,
    );
    const baseDistance = Math.hypot(
      landmarks[base].x - wrist.x,
      landmarks[base].y - wrist.y,
    );
    return tipDistance < baseDistance;
  });
  return curledFingers.length >= (wasFist ? 2 : 3);
}

function getDisplayHand(classification) {
  if (classification === "Left") return "left";
  if (classification === "Right") return "right";
  return null;
}

function setSwanImages(images) {
  for (const [name, image] of Object.entries(images)) {
    swans[name].src = image;
  }
}

function clearInteraction() {
  window.clearTimeout(interactionTimeout);
  scene.classList.remove("is-shaking");
  stopScreenFlash();
  scene.classList.remove("is-action-blurred");
  for (const swan of Object.values(swans)) {
    swan.classList.remove("is-eating");
  }
  setSwanImages(defaultSwanImages);
}

function startInteraction(mode) {
  window.clearTimeout(interactionTimeout);
  clearInteraction();

  if (mode === "feeding") {
    setSwanImages(eatingSwanImages);
    for (const swan of Object.values(swans)) {
      swan.classList.add("is-eating");
    }
  } else if (mode === "angry-left") {
    swans.left.src = "assests/Angry_Left_Swan.PNG";
  } else if (mode === "angry-right") {
    swans.right.src = "assests/Angry_Right_Swan.PNG";
  } else {
    swans.middle.src = "assests/Angry_Middle_Swan.PNG";
  }

  if (mode.startsWith("angry-")) {
    scene.classList.add("is-shaking");
    angrySwanTriggerCount = Math.min(angrySwanTriggerCount + 1, FINGERLESS_TRIGGER_COUNT);
  }
  interactionTimeout = window.setTimeout(
    clearInteraction,
    mode === "feeding" ? FEEDING_DURATION : 4_000,
  );
}

function updateInteraction(leftHand, rightHand) {
  const sceneBounds = scene.getBoundingClientRect();
  const isTouchingSwan = (hand, swan, touchRadius = 0.14) => {
    if (!hand) return false;
    const centerX = swan.offsetLeft + swan.offsetWidth / 2;
    const centerY = swan.offsetTop + swan.offsetWidth * 0.3;
    return Math.hypot(
      (hand.position.x - centerX) / sceneBounds.width,
      (hand.position.y - centerY) / sceneBounds.width,
    ) < touchRadius;
  };
  const isTouchingMiddle = (hand) => isTouchingSwan(hand, swans.middle);
  const mode = isTouchingMiddle(leftHand)
    ? "feeding"
    : isTouchingMiddle(rightHand) && !rightHand.isFist
      ? "angry-middle"
      : isTouchingSwan(rightHand, swans.left, 0.18) && !rightHand.isFist
        ? "angry-left"
        : isTouchingSwan(rightHand, swans.right, 0.18) && !rightHand.isFist
          ? "angry-right"
          : null;

  if (!mode) {
    contactMode = null;
    return;
  }
  if (mode !== contactMode) {
    contactMode = mode;
    startInteraction(mode);
  }
}

function renderHands(results) {
  const sceneBounds = scene.getBoundingClientRect();
  const detectedHands = new Map();

  results.landmarks.forEach((landmarks, index) => {
    const classification = results.handedness[index]?.[0]?.categoryName;
    if (!classification) return;

    const side = getDisplayHand(classification);
    if (!side) return;
    const wrist = landmarks[0];
    const palm = landmarks[9];
    const position = {
      x: (1 - palm.x) * sceneBounds.width,
      y: palm.y * sceneBounds.height,
    };
    const palmWidth = Math.hypot(
      (landmarks[5].x - landmarks[17].x) * sceneBounds.width,
      (landmarks[5].y - landmarks[17].y) * sceneBounds.height,
    );
    const handWidth = Math.max(100, palmWidth * 8.4);
    const angle = Math.atan2(
      (palm.y - wrist.y) * sceneBounds.height,
      (wrist.x - palm.x) * sceneBounds.width,
    ) * 180 / Math.PI + 90;
    const wasFist = fistStates.get(side) ?? false;
    const isFist = getHandIsFist(landmarks, wasFist);
    fistStates.set(side, isFist);
    if (isFist !== wasFist) {
      if (side === "right") updateFishAnimations(isFist);
      if (side === "left" && isFist) {
        spawnDucks().catch((error) => console.error("Unable to spawn ducks.", error));
      }
    }
    detectedHands.set(side, { position, handWidth, angle, isFist });

    let element = handElements.get(side);
    if (!element) {
      element = document.createElement("img");
      element.className = "tracked-hand";
      element.alt = "";
      handsLayer.append(element);
      handElements.set(side, element);
    }

    const defaultHandImage = side === "left"
      ? "assests/LeftHand.PNG"
      : angrySwanTriggerCount >= FINGERLESS_TRIGGER_COUNT
        ? "assests/Fingerless_RightHand.PNG"
        : "assests/RightHand.PNG";
    const fistImage = side === "left" ? "assests/LeftFist.PNG" : "assests/Fist.PNG";
    const imagePath = isFist ? fistImage : defaultHandImage;
    if (element.getAttribute("src") !== imagePath) {
      element.src = imagePath;
      if (
        side === "right"
        && imagePath === "assests/Fingerless_RightHand.PNG"
        && !fingerlessEffectsTriggered
      ) {
        fingerlessEffectsTriggered = true;
        flashScreenRed();
      }
    }
    element.style.width = `${handWidth * (isFist ? 1.36 : 1)}px`;
    element.style.left = `${position.x}px`;
    element.style.top = `${position.y}px`;
    element.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
  });

  for (const [side, element] of handElements) {
    if (!detectedHands.has(side)) element.remove();
  }
  for (const side of handElements.keys()) {
    if (!detectedHands.has(side)) handElements.delete(side);
  }
  for (const side of fistStates.keys()) {
    if (!detectedHands.has(side)) {
      if (side === "right" && fistStates.get(side)) {
        updateFishAnimations(false);
      }
      fistStates.delete(side);
    }
  }
  const leftHand = detectedHands.get("left");
  const rightHand = detectedHands.get("right");
  updateDuckTouches(leftHand, rightHand);
  updateInteraction(leftHand, rightHand);
}

function trackHands() {
  if (!handLandmarker || camera.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    animationFrame = requestAnimationFrame(trackHands);
    return;
  }

  if (camera.currentTime !== lastFrameTime) {
    lastFrameTime = camera.currentTime;
    renderHands(handLandmarker.detectForVideo(camera, performance.now()));
  }
  animationFrame = requestAnimationFrame(trackHands);
}

async function stopCamera() {
  cancelAnimationFrame(animationFrame);
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = undefined;
  camera.srcObject = null;
  handLandmarker?.close();
  handLandmarker = undefined;
  handElements.clear();
  fistStates.clear();
  handsLayer.replaceChildren();
  clearDuckEating();
  duckEatingContactActive = false;
  duckSpawnToken += 1;
  duckSpawnPending = false;
  duckElements.clear();
  ducksLayer.replaceChildren();
  contactMode = null;
  for (const fish of Object.values(fishAnimations)) {
    resetFishAnimation(fish);
  }
  clearInteraction();
  cameraButton.setAttribute("aria-label", "Start camera");
  cameraButton.setAttribute("aria-pressed", "false");
}

function waitForCameraMetadata() {
  if (camera.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();

  return new Promise((resolve, reject) => {
    let timeout;
    const cleanup = () => {
      window.clearTimeout(timeout);
      camera.removeEventListener("loadedmetadata", onLoadedMetadata);
      camera.removeEventListener("error", onError);
    };
    const onLoadedMetadata = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(camera.error ?? new Error("Unable to load video from camera."));
    };

    camera.addEventListener("loadedmetadata", onLoadedMetadata);
    camera.addEventListener("error", onError);
    timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for camera video."));
    }, 10_000);
    if (camera.readyState >= HTMLMediaElement.HAVE_METADATA) onLoadedMetadata();
  });
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access requires HTTPS or localhost.");
  }

  cameraStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: "user",
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  });
  camera.srcObject = cameraStream;
  await waitForCameraMetadata();
  await camera.play();

  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm",
  );
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  cameraButton.setAttribute("aria-label", "Stop camera");
  cameraButton.setAttribute("aria-pressed", "true");
  trackHands();
}

cameraButton.addEventListener("click", async () => {
  cameraButton.disabled = true;
  try {
    if (cameraStream) {
      await stopCamera();
    } else {
      await startCamera();
    }
  } catch (error) {
    await stopCamera();
    window.alert(error instanceof Error ? error.message : String(error));
  } finally {
    cameraButton.disabled = false;
  }
});
