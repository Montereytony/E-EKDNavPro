import { isNativeAndroid } from './native-bridge.js';

const MAC_PATTERN = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const connectionHint = isNativeAndroid
  ? 'Android will connect directly to EKD01 using this address.'
  : 'Chrome does not allow direct MAC connections. When prompted, select EKD01 in the Bluetooth picker.';

export class PairingManager {
  constructor() {
    this.video = document.getElementById('qr-video');
    this.canvas = document.getElementById('qr-canvas');
    this.scanTimer = null;
    this.stream = null;
    this.detector = null;
    this.scanning = false;
  }

  async start() {
    this.stop();
    const status = document.getElementById('qr-status');
    const manualInput = document.getElementById('manual-mac-input');
    const retryButton = document.getElementById('btn-retry-camera');
    const connectButton = document.getElementById('btn-pair-connect');
    const viewfinder = document.getElementById('qr-viewfinder');
    const result = document.getElementById('qr-result');

    manualInput.value = '';
    result.classList.add('hidden');
    viewfinder.classList.remove('hidden');
    manualInput.classList.remove('hidden');
    retryButton.classList.add('hidden');
    connectButton.disabled = true;
    status.textContent = 'Scan the device QR code or enter its Bluetooth address.';

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      status.textContent = 'Camera requires HTTPS or localhost. You can enter the address manually.';
      return;
    }

    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) {
          this.detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        }
      } catch (error) {
        console.warn('BarcodeDetector not available; using fallback QR reader:', error);
      }
    }

    if (!this.detector && typeof window.jsQR !== 'function') {
      status.textContent = 'Could not load QR reader. Enter the address manually.';
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.scanning = true;
      status.textContent = 'Point at the screen QR code.';
      this.scan();
    } catch (error) {
      this.stopCamera();
      status.textContent = error.name === 'NotAllowedError'
        ? 'Camera permission denied. You can enter the address manually.'
        : `Could not start camera: ${error.message}`;
      retryButton.classList.remove('hidden');
    }
  }

  async scan() {
    if (!this.scanning) return;
    try {
      if (this.video.videoWidth > 0) {
        this.canvas.width = this.video.videoWidth;
        this.canvas.height = this.video.videoHeight;
        const context = this.canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(this.video, 0, 0);
        const imageData = context.getImageData(0, 0, this.canvas.width, this.canvas.height);
        const value = this.detector
          ? (await this.detector.detect(this.canvas)).find(code =>
            MAC_PATTERN.test(code.rawValue.trim().toUpperCase())
          )?.rawValue
          : window.jsQR(imageData.data, imageData.width, imageData.height)?.data;
        if (value && MAC_PATTERN.test(value.trim().toUpperCase())) {
          this.showAddress(value.trim().toUpperCase());
          return;
        }
      }
    } catch (error) {
      document.getElementById('qr-status').textContent = `Error reading QR code: ${error.message}`;
    }
    this.scanTimer = setTimeout(() => this.scan(), 250);
  }

  showAddress(address) {
    document.getElementById('manual-mac-input').value = address;
    document.getElementById('qr-device-mac').textContent = `Detected address: ${address}`;
    document.getElementById('qr-result').classList.remove('hidden');
    document.getElementById('btn-pair-connect').disabled = false;
    document.getElementById('qr-status').textContent = connectionHint;
    this.stopCamera();
    if (navigator.vibrate) navigator.vibrate(50);
  }

  validateManualAddress() {
    const input = document.getElementById('manual-mac-input');
    const address = input.value.trim().toUpperCase();
    const valid = MAC_PATTERN.test(address);
    input.value = address;
    document.getElementById('btn-pair-connect').disabled = !valid;
    if (valid) {
      document.getElementById('qr-device-mac').textContent = `Entered address: ${address}`;
      document.getElementById('qr-result').classList.remove('hidden');
      document.getElementById('qr-status').textContent = connectionHint;
    } else {
      document.getElementById('qr-result').classList.add('hidden');
    }
  }

  stopCamera() {
    this.scanning = false;
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  stop() {
    this.stopCamera();
    this.detector = null;
  }
}
