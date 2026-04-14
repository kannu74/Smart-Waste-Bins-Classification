import { useEffect, useMemo, useRef, useState } from 'react';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8010';
const BIN_ID = 'bin-001';

export default function ThrowPage({ token, persistedState, onStateChange }) {
  const [items, setItems] = useState(persistedState?.items || []);
  const [selectedIds, setSelectedIds] = useState(persistedState?.selectedIds || []);
  const [isRunning, setIsRunning] = useState(false);
  const [results, setResults] = useState(persistedState?.results || []);
  const [trashIds, setTrashIds] = useState(persistedState?.trashIds || []);
  const [capturedTrashCount, setCapturedTrashCount] = useState(persistedState?.capturedTrashCount || 0);
  const [statusMessage, setStatusMessage] = useState(persistedState?.statusMessage || '');
  const [isCameraUploading, setIsCameraUploading] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    let mounted = true;

    const shuffle = (array) => {
      const arr = array.slice();
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    };

    const loadSamples = async () => {
      if (persistedState?.items?.length) {
        return;
      }
      try {
        const response = await fetch('/default-trash/manifest.json');
        if (!response.ok) {
          return;
        }
        let data = await response.json();
        if (mounted && Array.isArray(data)) {
          data = shuffle(data).slice(0, 30);
          const prepared = data.map((item, index) => ({
            id: `trash-${index + 1}`,
            name: `Trash ${index + 1}`,
            url: item.url,
            status: 'idle'
          }));
          setItems(prepared);
        }
      } catch {
        setStatusMessage('Could not load sample images');
      }
    };

    loadSamples();
    return () => {
      mounted = false;
    };
  }, [persistedState?.items]);

  useEffect(() => {
    if (!onStateChange) {
      return;
    }
    onStateChange({
      items,
      selectedIds,
      results,
      trashIds,
      capturedTrashCount,
      statusMessage
    });
  }, [items, selectedIds, results, trashIds, capturedTrashCount, statusMessage, onStateChange]);

  const selectedItems = useMemo(() => items.filter((item) => selectedIds.includes(item.id)), [items, selectedIds]);
  const trashCount = trashIds.length + capturedTrashCount;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const runPredictForItem = async (item) => {
    const imageResponse = await fetch(item.url);
    if (!imageResponse.ok) {
      throw new Error(`Could not load ${item.name}`);
    }

    const blob = await imageResponse.blob();
    const file = new File([blob], item.name, { type: blob.type || 'image/jpeg' });
    const formData = new FormData();
    formData.append('file', file);
    formData.append('bin_id', BIN_ID);

    const predictResponse = await fetch(`${API_BASE_URL}/predict`, {
      method: 'POST',
      body: formData,
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
    if (!predictResponse.ok) {
      throw new Error('Prediction failed');
    }

    const data = await predictResponse.json();
    return {
      id: item.id,
      name: item.name,
      predictedClass: data.class,
      confidence: Number(data.confidence || 0),
      image: data.image_base64 ? `data:image/jpeg;base64,${data.image_base64}` : item.url
    };
  };

  const runPredictForFile = async (file, itemId, itemName) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('bin_id', BIN_ID);

    const predictResponse = await fetch(`${API_BASE_URL}/predict`, {
      method: 'POST',
      body: formData,
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (!predictResponse.ok) {
      throw new Error('Prediction failed');
    }

    const data = await predictResponse.json();
    return {
      id: itemId,
      name: itemName,
      predictedClass: data.class,
      confidence: Number(data.confidence || 0),
      image: data.image_base64 ? `data:image/jpeg;base64,${data.image_base64}` : URL.createObjectURL(file)
    };
  };

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const openCamera = async () => {
    if (isCameraUploading || isRunning) {
      return;
    }

    if (!navigator?.mediaDevices?.getUserMedia) {
      setStatusMessage('Camera is not supported in this browser');
      return;
    }

    setCameraError('');
    setStatusMessage('');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' }
        },
        audio: false
      });

      streamRef.current = stream;
      setIsCameraOpen(true);
    } catch {
      setStatusMessage('Could not open camera. Please allow camera access.');
    }
  };

  const closeCamera = () => {
    setIsCameraOpen(false);
    setCameraError('');
    stopCameraStream();
  };

  const captureFromCamera = async () => {
    if (!videoRef.current || !canvasRef.current || isCameraUploading) {
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('Unable to capture image from camera');
      return;
    }

    context.drawImage(video, 0, 0, width, height);

    const blob = await new Promise((resolve) => {
      canvas.toBlob((generatedBlob) => resolve(generatedBlob), 'image/jpeg', 0.92);
    });

    if (!blob) {
      setCameraError('Could not process captured image');
      return;
    }

    setCameraError('');
    setIsCameraUploading(true);
    const timestamp = Date.now();
    const file = new File([blob], `capture-${timestamp}.jpg`, { type: 'image/jpeg' });
    const itemId = `capture-${timestamp}`;
    const itemName = `Capture ${new Date(timestamp).toLocaleTimeString()}`;

    try {
      const result = await runPredictForFile(file, itemId, itemName);
      setResults((prev) => [...prev, result]);
      setCapturedTrashCount((prev) => prev + 1);
      setStatusMessage('Captured image was thrown and analyzed');
      closeCamera();
    } catch {
      setCameraError('Failed to analyze captured image');
    } finally {
      setIsCameraUploading(false);
    }
  };

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, []);

  useEffect(() => {
    const attachStream = async () => {
      if (!isCameraOpen || !videoRef.current || !streamRef.current) {
        return;
      }

      try {
        videoRef.current.srcObject = streamRef.current;
        await videoRef.current.play();
      } catch {
        setCameraError('Camera preview could not start. Try reopening camera.');
      }
    };

    attachStream();
  }, [isCameraOpen]);

  const onThrowSelected = async () => {
    if (selectedIds.length === 0 || isRunning) {
      return;
    }

    setStatusMessage('');
    setIsRunning(true);
    const toThrow = items.filter((item) => selectedIds.includes(item.id) && !trashIds.includes(item.id));

    for (const item of toThrow) {
      setItems((prev) => prev.map((current) => (current.id === item.id ? { ...current, status: 'throwing' } : current)));
      await sleep(650);
      try {
        const result = await runPredictForItem(item);
        setResults((prev) => [...prev, result]);
        setItems((prev) => prev.map((current) => (current.id === item.id ? { ...current, status: 'done' } : current)));
        setTrashIds((prev) => [...prev, item.id]);
      } catch {
        setItems((prev) => prev.map((current) => (current.id === item.id ? { ...current, status: 'error' } : current)));
      }
      await sleep(140);
    }

    setSelectedIds([]);
    setIsRunning(false);
    setStatusMessage('Selected items were thrown and analyzed');
  };

  const onEmptyBin = async () => {
    setStatusMessage('');
    try {
      const response = await fetch(`${API_BASE_URL}/bin/empty`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ bin_id: BIN_ID })
      });
      if (!response.ok) {
        throw new Error('Could not mark bin as empty');
      }
      setTrashIds([]);
      setCapturedTrashCount(0);
      setItems((prev) => prev.map((item) => ({ ...item, status: 'idle' })));
      setSelectedIds([]);
      setStatusMessage('Bin emptied event recorded successfully');
    } catch (err) {
      setStatusMessage(err.message || 'Failed to empty bin');
    }
  };

  return (
    <section className="grid gap-6 md:grid-cols-[1fr_300px]">
      <div className="animate-floatIn rounded-2xl border border-forest-300/25 bg-black p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl tracking-[0.1em]">Throw Into Dustbin</h2>
            <p className="mt-1 font-body text-sm text-forest-300/70">Select one or more images and throw them for prediction.</p>
          </div>
          <div className="text-right">
            <p className="font-display text-xs tracking-[0.08em] text-forest-300/80">IN BIN</p>
            <p className="font-body text-sm">{trashCount}</p>
          </div>
        </div>

        <div className="mt-4">
          <div className="grid grid-cols-5 gap-2 md:grid-cols-10">
            {items.map((item) => {
              const isSelected = selectedIds.includes(item.id);
              const isDisabled = trashIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    setSelectedIds((prev) => (isSelected ? prev.filter((id) => id !== item.id) : [...prev, item.id]));
                  }}
                  className={`relative overflow-hidden rounded-md border transition ${isSelected ? 'border-forest-300 ring-2 ring-forest-300' : 'border-forest-300/25'} ${item.status === 'done' || item.status === 'error' ? 'opacity-20' : ''} ${item.status === 'throwing' ? 'throw-to-bin' : ''} ${isDisabled ? 'cursor-not-allowed opacity-40' : ''}`}
                  title={item.name}
                >
                  <img src={item.url} alt={item.name} className="h-14 w-full object-cover" loading="lazy" />
                  <span className="absolute left-1 bottom-1 rounded bg-black/90 px-1.5 py-0.5 text-xs font-bold text-forest-300/90">{item.name}</span>
                  {isSelected && <span className="absolute right-1 top-1 h-3 w-3 rounded-full border border-white bg-forest-300/80" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-3">
          <button
            onClick={onThrowSelected}
            disabled={isRunning || selectedIds.length === 0}
            className="rounded-lg border border-forest-300/50 bg-forest-700 px-4 py-2 font-body transition hover:bg-forest-500 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {isRunning ? 'Throwing + Analyzing...' : 'Throw Into Trash'}
          </button>
          <button
            type="button"
            onClick={openCamera}
            disabled={isCameraUploading || isRunning}
            className="rounded-lg border border-forest-300/50 bg-forest-600 px-4 py-2 font-body transition hover:bg-forest-500 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {isCameraUploading ? 'Uploading Capture...' : 'Click Image'}
          </button>
          <button
            onClick={onEmptyBin}
            className="rounded-lg border border-forest-300/50 bg-forest-900 px-4 py-2 font-body transition hover:bg-forest-700"
          >
            Empty Bin
          </button>
        </div>

        {statusMessage ? <p className="mt-3 font-body text-sm text-forest-300/80">{statusMessage}</p> : null}

        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {results.slice(-8).map((resultItem) => (
            <article key={resultItem.id} className="rounded-xl border border-forest-300/25 bg-forest-900/40 p-3">
              <img src={resultItem.image} alt={resultItem.name} className="h-24 w-full rounded-md object-cover" />
              <p className="mt-2 truncate font-body text-xs text-forest-300/75">{resultItem.name}</p>
              <p className="font-display text-sm">{resultItem.predictedClass}</p>
              <p className="font-body text-xs text-forest-300/75">{(resultItem.confidence * 100).toFixed(2)}%</p>
            </article>
          ))}
        </div>
      </div>

      <aside className="animate-floatIn rounded-2xl border border-forest-300/25 bg-black p-5 shadow-sm [animation-delay:120ms]">
        <h3 className="font-display text-lg tracking-[0.1em]">Smart Dustbin</h3>
        <div className="mt-4 rounded-xl border border-forest-300/30 bg-forest-900/30 p-4 text-center">
          <div className="relative mx-auto h-44 w-40">
            <div className="absolute right-2 top-2 flex items-center gap-1 rounded-md border border-forest-300/35 bg-black/80 px-2 py-1">
              <div className="h-2 w-2 rounded-full bg-red-600 animate-blink" />
              <div className="h-2 w-2 rounded-full border border-forest-300/35" />
            </div>
            <div className={`absolute bottom-0 left-1/2 h-36 w-32 -translate-x-1/2 rounded-t-[20px] border-2 border-forest-300/45 bg-forest-900 ${isRunning ? 'animate-pulse' : ''}`}>
              <div className="mx-auto mt-12 h-16 w-16 rounded-full border border-forest-300/35 bg-black/70 shadow-inner" />
            </div>
            <div className="absolute bottom-[132px] left-1/2 h-3 w-36 -translate-x-1/2 rounded-full border border-forest-300/45 bg-black" />
          </div>
          <p className="mt-3 font-display text-xs tracking-[0.08em] text-forest-300/80">DUSTBIN STATUS</p>
          <p className="mt-1 font-body text-sm">{isRunning ? 'Receiving trash...' : 'Ready'}</p>
          <p className="mt-1 font-body text-xs text-forest-300/70">Items in trash: <span className="font-bold">{trashCount}</span></p>
        </div>

        <div className="mt-4 rounded-xl border border-forest-300/20 bg-forest-900/30 p-3">
          <p className="font-display text-xs tracking-[0.08em] text-forest-300/85">SELECTED IMAGE{selectedItems.length > 1 ? 'S' : ''}</p>
          {selectedItems.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {selectedItems.map((item) => (
                <img key={item.id} src={item.url} alt="Selected trash" className="h-16 w-16 rounded-md object-cover" />
              ))}
            </div>
          ) : (
            <p className="mt-2 font-body text-xs text-forest-300/60">No image selected</p>
          )}
        </div>
      </aside>

      {isCameraOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 px-4">
          <div className="w-full max-w-xl rounded-2xl border border-forest-300/35 bg-black p-4 shadow-xl">
            <p className="font-display text-sm tracking-[0.08em] text-forest-300">CAMERA PREVIEW</p>
            <div className="mt-3 overflow-hidden rounded-xl border border-forest-300/30 bg-forest-950/40">
              <video ref={videoRef} className="h-[300px] w-full object-cover md:h-[380px]" autoPlay playsInline muted />
            </div>
            {cameraError ? <p className="mt-3 font-body text-sm text-red-300">{cameraError}</p> : null}
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={captureFromCamera}
                disabled={isCameraUploading}
                className="rounded-lg border border-forest-300/50 bg-forest-700 px-4 py-2 font-body transition hover:bg-forest-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isCameraUploading ? 'Uploading Capture...' : 'Capture & Throw'}
              </button>
              <button
                type="button"
                onClick={closeCamera}
                disabled={isCameraUploading}
                className="rounded-lg border border-forest-300/40 bg-forest-900 px-4 py-2 font-body transition hover:bg-forest-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
            <canvas ref={canvasRef} className="hidden" />
          </div>
        </div>
      ) : null}
    </section>
  );
}
