// Atlas in VR with no connection. The Quest app is /headset/, where nobody sees a page, so like that
// page this opens VR by itself, and hangs a card there that says what is wrong. Nothing of Atlas can
// load at this point, which is why it draws with plain WebGL.
(() => {
  const button = document.getElementById('enter-vr');

  // The card, in pixels and in metres. Its text comes out between one and two degrees tall.
  const WIDTH = 1024;
  const HEIGHT = 416;
  const METRES = 1 / WIDTH;
  const AHEAD_M = 1.2;

  const VERTEX = `
    attribute vec2 corner;
    uniform mat4 projection, eye, card;
    varying vec2 at;
    void main() {
      at = vec2(corner.x + 0.5, 0.5 - corner.y);
      gl_Position = projection * eye * card * vec4(corner, 0.0, 1.0);
    }`;
  const FRAGMENT = `
    precision mediump float;
    uniform sampler2D words;
    varying vec2 at;
    void main() { gl_FragColor = texture2D(words, at); }`;

  function createRenderer() {
    const gl = document.createElement('canvas').getContext('webgl', { xrCompatible: true });
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.clearColor(0.008, 0.047, 0.078, 1);

    const [projection, eye, card] = ['projection', 'eye', 'card'].map((name) => gl.getUniformLocation(program, name));
    return {
      gl,
      write(lines) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawCard(lines));
      },
      draw(layer, views, place) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (const view of views) {
          const { x, y, width, height } = layer.getViewport(view);
          gl.viewport(x, y, width, height);
          gl.uniformMatrix4fv(projection, false, view.projectionMatrix);
          gl.uniformMatrix4fv(eye, false, view.transform.inverse.matrix);
          gl.uniformMatrix4fv(card, false, place);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      },
    };
  }

  function drawCard([heading, ...lines]) {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#041620';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = '#e8f2f4';
    ctx.textAlign = 'center';
    ctx.font = '600 56px system-ui, sans-serif';
    ctx.fillText(heading, WIDTH / 2, 130);
    ctx.font = '500 36px system-ui, sans-serif';
    lines.forEach((line, i) => ctx.fillText(line, WIDTH / 2, 230 + i * 64));
    return canvas;
  }

  /** In front of a head, upright, and as high as the eyes. Matrices are column by column, as WebGL takes them. */
  function placeCard(head) {
    const yaw = Math.atan2(head[8], head[10]);
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const width = WIDTH * METRES;
    return new Float32Array([
      cos * width, 0, -sin * width, 0,
      0, HEIGHT * METRES, 0, 0,
      sin, 0, cos, 0,
      head[12] - sin * AHEAD_M, head[13], head[14] - cos * AHEAD_M, 1,
    ]);
  }

  const say = (next) => renderer.write(['You’re offline', 'Connect the headset to Wi-Fi.', next, 'Squeeze the grip to leave.']);
  let renderer;
  let asking = false;

  /** A reload leaves VR, so it waits until there is a page to load. */
  async function tryAgain() {
    if (asking) return;
    asking = true;
    const answered = await fetch('/headset/', { method: 'HEAD', cache: 'no-store', redirect: 'manual' }).then(() => true, () => false);
    asking = false;
    if (answered) location.reload();
    else if (renderer) say('Still offline. Pull the trigger to try again.');
  }

  async function enter() {
    renderer ??= createRenderer();
    const session = await navigator.xr.requestSession('immersive-vr');
    const layer = new XRWebGLLayer(session, renderer.gl);
    session.updateRenderState({ baseLayer: layer });
    session.addEventListener('select', tryAgain);
    session.addEventListener('squeeze', () => { session.end().then(() => close(), () => {}); });
    say('Then pull the trigger to try again.');

    const space = await session.requestReferenceSpace('local');
    let place = null;
    // The headset's own recentre button brings the card back in front of the person.
    space.addEventListener('reset', () => { place = null; });
    session.requestAnimationFrame(function draw(_time, frame) {
      session.requestAnimationFrame(draw);
      const pose = frame.getViewerPose(space);
      if (!pose) return;
      place ??= placeCard(pose.transform.matrix);
      renderer.draw(layer, pose.views, place);
    });
  }

  // Without a press it is up to the browser whether VR opens, and the button is there.
  const open = () => enter().catch(() => {});
  addEventListener('online', tryAgain);
  if (!navigator.xr) return;
  button.addEventListener('click', open);
  navigator.xr.isSessionSupported('immersive-vr').then((supported) => { button.hidden = !supported; }, () => {});
  open();
})();
