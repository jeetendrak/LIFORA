import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  FileImage,
  FileText,
  Folder,
  FolderPlus,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  createMedicalFileRecord,
  createMedicalFolder,
  deleteMedicalFileRecord,
  deleteMedicalFolder,
  makeId,
  syncVaultToPublicProfile,
  updateMedicalFileRecord,
  updateMedicalFolder,
} from '../lib/firestoreApi';
import { useAuth } from '../context/AuthContext';
import {
  MAX_MEDICAL_FILE_BYTES,
  MEDICAL_FILE_CATEGORIES,
  MEDICAL_FOLDER_CATEGORIES,
  type MedicalFile,
  type MedicalFileCategory,
  type MedicalFolder,
  type MedicalFolderCategory,
  type PatientProfile,
} from '../types/lifora';

interface MedicalVaultPanelProps {
  patient: PatientProfile;
  isAdminView?: boolean;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isAllowedFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (
    mime.startsWith('image/') ||
    mime === 'application/pdf' ||
    mime === 'text/plain' ||
    mime === 'application/msword' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return true;
  }
  const lowerName = file.name.toLowerCase();
  return /\.(png|jpe?g|webp|gif|bmp|svg|pdf|txt|doc|docx)$/.test(lowerName);
}

function inferMimeType(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return 'application/octet-stream';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file'));
    reader.readAsDataURL(file);
  });
}

export function MedicalVaultPanel({ patient, isAdminView = false }: MedicalVaultPanelProps) {
  const { firebaseUser, role, getIdToken } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [folders, setFolders] = useState<MedicalFolder[]>([]);
  const [files, setFiles] = useState<MedicalFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFolderId, setActiveFolderId] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Feedback state
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create / rename folder modal
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderCategory, setNewFolderCategory] = useState<MedicalFolderCategory>('prescriptions');
  const [editingFolder, setEditingFolder] = useState<MedicalFolder | null>(null);

  // Upload form state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadCategory, setUploadCategory] = useState<MedicalFileCategory>('prescription');
  const [uploadFolderId, setUploadFolderId] = useState<string>('root');
  const [uploadRecordDate, setUploadRecordDate] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [uploadNotes, setUploadNotes] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Edit / move file modal
  const [editingFile, setEditingFile] = useState<MedicalFile | null>(null);
  const [editFileName, setEditFileName] = useState('');
  const [editFileFolderId, setEditFileFolderId] = useState('root');
  const [editFileCategory, setEditFileCategory] = useState<MedicalFileCategory>('prescription');
  const [editFileDate, setEditFileDate] = useState('');
  const [editFileNotes, setEditFileNotes] = useState('');

  // Inline preview modal
  const [previewFile, setPreviewFile] = useState<MedicalFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const actorRole = isAdminView ? role : 'customer';

  useEffect(() => {
    if (!firebaseUser || !patient?.id) return;
    setLoading(true);

    // Satisfy Firestore allow list security rules cleanly without composite indexes
    const folderQuery = isAdminView
      ? query(collection(db, 'medical_folders'), where('patientId', '==', patient.id))
      : query(collection(db, 'medical_folders'), where('ownerId', '==', firebaseUser.uid));

    const fileQuery = isAdminView
      ? query(collection(db, 'medical_files'), where('patientId', '==', patient.id))
      : query(collection(db, 'medical_files'), where('ownerId', '==', firebaseUser.uid));

    const unsubFolders = onSnapshot(
      folderQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as MedicalFolder)
          .filter((f) => f.patientId === patient.id)
          .sort((a, b) => a.name.localeCompare(b.name));
        setFolders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'medical_folders')
    );

    const unsubFiles = onSnapshot(
      fileQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as MedicalFile)
          .filter((f) => f.patientId === patient.id);
        setFiles(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'medical_files');
      }
    );

    return () => {
      unsubFolders();
      unsubFiles();
    };
  }, [firebaseUser, patient?.id, isAdminView]);

  const folderMap = useMemo(() => {
    const map = new Map<string, MedicalFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const filteredFiles = useMemo(() => {
    return files.filter((file) => {
      if (activeFolderId !== 'all') {
        const effectiveFolder = file.folderId || 'root';
        if (effectiveFolder !== activeFolderId) return false;
      }
      if (categoryFilter !== 'all' && file.category !== categoryFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const inName = file.fileName.toLowerCase().includes(q);
        const inNotes = (file.notes || '').toLowerCase().includes(q);
        const inCat = file.category.toLowerCase().includes(q);
        if (!inName && !inNotes && !inCat) return false;
      }
      return true;
    });
  }, [files, activeFolderId, categoryFilter, searchQuery]);

  const totalBytesUsed = useMemo(
    () => files.reduce((acc, f) => acc + (Number(f.fileSize) || 0), 0),
    [files]
  );

  const showNotice = (msg: string) => {
    setErrorMsg(null);
    setNoticeMsg(msg);
    setTimeout(() => setNoticeMsg(null), 4000);
  };

  const handleFilePick = (file: File | null) => {
    setErrorMsg(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size === 0) {
      setErrorMsg('Selected file is empty (0 bytes).');
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_MEDICAL_FILE_BYTES) {
      setErrorMsg(
        `"${file.name}" is ${formatBytes(file.size)}. Maximum allowed file size is 5.00 MB.`
      );
      setSelectedFile(null);
      return;
    }
    if (!isAllowedFile(file)) {
      setErrorMsg(
        'Unsupported file format. Upload prescriptions, lab tests, or X-rays as JPG, PNG, WebP, PDF, TXT, DOC, or DOCX.'
      );
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
    if (activeFolderId !== 'all') {
      setUploadFolderId(activeFolderId);
    }
  };

  const handleCreateOrUpdateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (editingFolder) {
        await updateMedicalFolder({
          folder: editingFolder,
          name: newFolderName,
          category: newFolderCategory,
          actorRole,
        });
        await syncVaultToPublicProfile(patient).catch(() => null);
        showNotice(`Folder "${newFolderName.trim()}" updated.`);
        setEditingFolder(null);
      } else {
        const created = await createMedicalFolder({
          ownerId: patient.ownerId,
          patientId: patient.id,
          name: newFolderName,
          category: newFolderCategory,
          actorRole,
        });
        await syncVaultToPublicProfile(patient).catch(() => null);
        setActiveFolderId(created.id);
        setUploadFolderId(created.id);
        showNotice(`Created folder "${created.name}".`);
      }
      setNewFolderName('');
      setShowNewFolderForm(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Folder operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFolder = async (folder: MedicalFolder) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const filesInFolder = files.filter((f) => f.folderId === folder.id);
      await deleteMedicalFolder({ folder, filesInFolder, actorRole });
      await syncVaultToPublicProfile(patient).catch(() => null);
      if (activeFolderId === folder.id) setActiveFolderId('all');
      if (uploadFolderId === folder.id) setUploadFolderId('root');
      showNotice(
        `Deleted folder "${folder.name}". ${filesInFolder.length} file(s) moved to Unfiled Records.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete folder.');
    } finally {
      setBusy(false);
    }
  };

  const uploadViaServerVault = async (
    fileId: string,
    file: File,
    mimeType: string
  ): Promise<{ storagePath: string; downloadUrl: string; storageBackend: 'server_vault' }> => {
    const token = await getIdToken();
    if (!token) throw new Error('Authentication token unavailable');
    const base64Data = await fileToBase64(file);
    const resp = await fetch('/api/vault/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileId,
        patientId: patient.id,
        fileName: file.name,
        mimeType,
        base64Data,
        docKind: 'vault',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      error?: string;
      storagePath?: string;
    };
    if (!resp.ok || !data.storagePath) {
      throw new Error(data.error || 'Server vault upload failed');
    }
    return {
      storagePath: data.storagePath,
      downloadUrl: '',
      storageBackend: 'server_vault',
    };
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setErrorMsg('Please choose a medical file (max 5 MB) to upload.');
      return;
    }
    if (selectedFile.size > MAX_MEDICAL_FILE_BYTES) {
      setErrorMsg('File exceeds the 5 MB limit.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    const fileId = makeId('med');
    const mimeType = inferMimeType(selectedFile);
    const safeFileName = selectedFile.name.trim().slice(0, 180);

    try {
      let storageResult: {
        storagePath: string;
        downloadUrl: string;
        storageBackend: 'firebase_storage' | 'server_vault';
      };

      // Prefer Firebase Storage, fall back quickly to persistent Express + Firestore vault if bucket/CORS is unavailable
      try {
        const storagePath = `medical_vault/${patient.ownerId}/${patient.id}/${fileId}_${safeFileName.replace(/[^a-zA-Z0-9._\-]/g, '_')}`;
        const storageRef = ref(storage, storagePath);
        await Promise.race([
          uploadBytes(storageRef, selectedFile, { contentType: mimeType }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Firebase Storage upload timed out')), 2500)
          ),
        ]);
        const url = await getDownloadURL(storageRef);
        storageResult = {
          storagePath,
          downloadUrl: url,
          storageBackend: 'firebase_storage',
        };
      } catch {
        storageResult = await uploadViaServerVault(fileId, selectedFile, mimeType);
      }

      await createMedicalFileRecord(
        {
          id: fileId,
          ownerId: patient.ownerId,
          patientId: patient.id,
          folderId: uploadFolderId || 'root',
          fileName: safeFileName,
          mimeType,
          fileSize: selectedFile.size,
          category: uploadCategory,
          recordDate: uploadRecordDate,
          notes: uploadNotes.trim(),
          storagePath: storageResult.storagePath,
          downloadUrl: storageResult.downloadUrl,
          storageBackend: storageResult.storageBackend,
        },
        actorRole
      );
      await syncVaultToPublicProfile(patient).catch(() => null);

      setSelectedFile(null);
      setUploadNotes('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      showNotice(`Uploaded "${safeFileName}" (${formatBytes(selectedFile.size)}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Medical document upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const resolveFileAccessUrl = async (
    file: MedicalFile,
    disposition: 'inline' | 'attachment'
  ): Promise<string> => {
    if (file.storageBackend === 'firebase_storage' && file.downloadUrl) {
      return file.downloadUrl;
    }
    const token = await getIdToken();
    if (!token) throw new Error('Authentication required to read medical file');
    const resp = await fetch('/api/vault/sign-read', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fileId: file.id, disposition }),
    });
    const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!resp.ok || !data.url) {
      throw new Error(data.error || 'Could not authorize medical document access');
    }
    return data.url;
  };

  const handleOpenPreview = async (file: MedicalFile) => {
    setPreviewFile(file);
    setPreviewUrl(null);
    setPreviewLoading(true);
    setErrorMsg(null);
    try {
      const url = await resolveFileAccessUrl(file, 'inline');
      setPreviewUrl(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to preview file.');
      setPreviewFile(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadFile = async (file: MedicalFile) => {
    setErrorMsg(null);
    try {
      const url = await resolveFileAccessUrl(file, 'attachment');
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleDeleteFile = async (file: MedicalFile) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (file.storageBackend === 'firebase_storage' && file.storagePath) {
        await deleteObject(ref(storage, file.storagePath)).catch(() => null);
      } else if (file.storageBackend === 'server_vault') {
        const token = await getIdToken();
        if (token) {
          await fetch(`/api/vault/file/${encodeURIComponent(file.id)}`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ownerId: file.ownerId, patientId: file.patientId }),
          }).catch(() => null);
        }
      }
      await deleteMedicalFileRecord(file, actorRole);
      await syncVaultToPublicProfile(patient).catch(() => null);
      if (previewFile?.id === file.id) {
        setPreviewFile(null);
        setPreviewUrl(null);
      }
      showNotice(`Deleted "${file.fileName}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete medical document.');
    } finally {
      setBusy(false);
    }
  };

  const openEditFileModal = (file: MedicalFile) => {
    setEditingFile(file);
    setEditFileName(file.fileName);
    setEditFileFolderId(file.folderId || 'root');
    setEditFileCategory(file.category);
    setEditFileDate(file.recordDate || '');
    setEditFileNotes(file.notes || '');
  };

  const handleSaveFileEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFile || !editFileName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateMedicalFileRecord({
        file: editingFile,
        updates: {
          fileName: editFileName,
          folderId: editFileFolderId || 'root',
          category: editFileCategory,
          recordDate: editFileDate,
          notes: editFileNotes,
        },
        actorRole,
      });
      await syncVaultToPublicProfile(patient).catch(() => null);
      setEditingFile(null);
      showNotice('Document details and folder organization updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update document.');
    } finally {
      setBusy(false);
    }
  };

  const getCategoryLabel = (cat: MedicalFileCategory) =>
    MEDICAL_FILE_CATEGORIES.find((c) => c.value === cat)?.label || cat;

  const getFolderCategoryLabel = (cat: MedicalFolderCategory) =>
    MEDICAL_FOLDER_CATEGORIES.find((c) => c.value === cat)?.label || cat;

  return (
    <div className="space-y-6">
      {/* Header Summary Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Medical History Vault</h2>
          <p className="text-xs text-slate-500 mt-1">
            Organize prescriptions, diagnostic lab tests, X-rays, and hospital summaries for{' '}
            <span className="font-semibold text-slate-700">{patient.fullName}</span> · Max 5.00 MB per file
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-600 font-mono tabular-nums">
          <span>{folders.length} folders</span>
          <span aria-hidden="true">·</span>
          <span>{files.length} documents</span>
          <span aria-hidden="true">·</span>
          <span>{formatBytes(totalBytesUsed)} stored</span>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-700 hover:text-red-950 shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {noticeMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium px-4 py-3 rounded-xl">
          {noticeMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar: Folders & Organization */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Medical Folders</h3>
            <button
              type="button"
              onClick={() => {
                setEditingFolder(null);
                setNewFolderName('');
                setNewFolderCategory('prescriptions');
                setShowNewFolderForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Folder
            </button>
          </div>

          {showNewFolderForm && (
            <form
              onSubmit={handleCreateOrUpdateFolder}
              className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-3"
            >
              <p className="text-xs font-semibold text-slate-800">
                {editingFolder ? 'Rename Folder' : 'Create Medical Folder'}
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Folder Name *</label>
                <input
                  required
                  maxLength={80}
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="e.g. Cardiology 2026"
                  className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Folder Category</label>
                <select
                  value={newFolderCategory}
                  onChange={(e) => setNewFolderCategory(e.target.value as MedicalFolderCategory)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs bg-white"
                >
                  {MEDICAL_FOLDER_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowNewFolderForm(false);
                    setEditingFolder(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  {editingFolder ? 'Save Folder' : 'Create Folder'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveFolderId('all')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                activeFolderId === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Folder className="w-4 h-4 shrink-0" />
                <span className="truncate">All Medical Records</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] opacity-80">{files.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFolderId('root')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                activeFolderId === 'root'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Folder className="w-4 h-4 shrink-0" />
                <span className="truncate">Unfiled Records</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] opacity-80">
                {files.filter((f) => !f.folderId || f.folderId === 'root').length}
              </span>
            </button>

            {folders.map((folder) => {
              const count = files.filter((f) => f.folderId === folder.id).length;
              const isSelected = activeFolderId === folder.id;
              return (
                <div
                  key={folder.id}
                  className={`flex items-center justify-between gap-1 px-3 py-2 rounded-lg text-xs transition-colors ${
                    isSelected ? 'bg-blue-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFolderId(folder.id);
                      setUploadFolderId(folder.id);
                    }}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    <Folder className="w-4 h-4 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-medium truncate">{folder.name}</p>
                      <p className={`text-[11px] truncate ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                        {getFolderCategoryLabel(folder.category)}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="font-mono tabular-nums text-[11px] px-1">{count}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFolder(folder);
                        setNewFolderName(folder.name);
                        setNewFolderCategory(folder.category);
                        setShowNewFolderForm(true);
                      }}
                      title="Rename folder"
                      className={`p-1 rounded ${isSelected ? 'hover:bg-blue-600' : 'hover:bg-slate-200'}`}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFolder(folder)}
                      title="Delete folder"
                      className={`p-1 rounded ${
                        isSelected ? 'hover:bg-blue-600' : 'text-red-600 hover:bg-red-50'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right Workspace: Upload + File List */}
        <div className="lg:col-span-8 space-y-6">
          {/* Upload Medical File Form */}
          <form
            onSubmit={handleUploadFile}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Upload Prescription, Lab Test, X-Ray or Record</h3>
              <span className="text-xs font-mono text-slate-500">Max file size: 5.00 MB</span>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilePick(e.dataTransfer.files?.[0] || null);
              }}
              className={`border border-dashed rounded-xl p-5 text-center transition-colors ${
                isDragging ? 'border-blue-600 bg-blue-50' : 'border-slate-300 bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.txt,.doc,.docx"
                onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
                className="hidden"
                id={`vault-file-input-${patient.id}`}
              />
              <Upload className="w-6 h-6 text-slate-500 mx-auto" />
              {selectedFile ? (
                <div className="mt-2 space-y-1">
                  <p className="text-xs font-semibold text-slate-900">{selectedFile.name}</p>
                  <p className="text-xs font-mono tabular-nums text-emerald-700">
                    {formatBytes(selectedFile.size)} · Ready to upload
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="text-xs text-slate-500 underline hover:text-slate-800"
                  >
                    Clear selection
                  </button>
                </div>
              ) : (
                <div className="mt-2">
                  <label
                    htmlFor={`vault-file-input-${patient.id}`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50"
                  >
                    Choose Medical File
                  </label>
                  <p className="mt-1.5 text-xs text-slate-500">
                    Drag and drop or browse JPG, PNG, WebP, PDF, TXT, or DOCX (up to 5 MB)
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Document Type</label>
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as MedicalFileCategory)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  {MEDICAL_FILE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Destination Folder</label>
                <select
                  value={uploadFolderId}
                  onChange={(e) => setUploadFolderId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  <option value="root">Unfiled Records</option>
                  {folders.map((fld) => (
                    <option key={fld.id} value={fld.id}>
                      {fld.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Record Date</label>
                <input
                  type="date"
                  value={uploadRecordDate}
                  onChange={(e) => setUploadRecordDate(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Clinical Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={uploadNotes}
                  onChange={(e) => setUploadNotes(e.target.value)}
                  placeholder="Doctor name, hospital, dosage or scan summary..."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !selectedFile}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
              >
                {busy ? 'Uploading...' : 'Upload to Medical Vault'}
              </button>
            </div>
          </form>

          {/* Search & Category Filter Bar + Document List */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search prescriptions, lab reports, notes..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    categoryFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All
                </button>
                {MEDICAL_FILE_CATEGORIES.map((cat) => (
                  <button
                    key={cat.value}
                    type="button"
                    onClick={() => setCategoryFilter(cat.value)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                      categoryFilter === cat.value
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="space-y-2 py-4">
                <div className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                <div className="h-12 bg-slate-100 rounded-lg animate-pulse" />
              </div>
            ) : filteredFiles.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-800">
                  No medical records in this view yet
                </p>
                <p className="text-xs text-slate-500">
                  Upload a prescription, blood test, X-ray, or hospital summary (up to 5 MB) using the uploader above.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredFiles.map((file) => {
                  const isImage = file.mimeType.startsWith('image/');
                  const folderName =
                    file.folderId && file.folderId !== 'root'
                      ? folderMap.get(file.folderId)?.name || 'Custom Folder'
                      : 'Unfiled Records';
                  return (
                    <div
                      key={file.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="p-2 rounded-lg bg-slate-100 text-slate-700 shrink-0">
                          {isImage ? (
                            <FileImage className="w-4 h-4" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {file.fileName}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span>{getCategoryLabel(file.category)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{folderName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatBytes(file.fileSize)}</span>
                            {file.recordDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{file.recordDate}</span>
                              </>
                            )}
                          </div>
                          {file.notes && (
                            <p className="mt-1 text-xs text-slate-600 line-clamp-2">{file.notes}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenPreview(file)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadFile(file)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditFileModal(file)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Move / Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteFile(file)}
                          title="Delete document"
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Edit / Move File Modal */}
      {editingFile && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveFileEdits}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Organize &amp; Edit Document</h3>
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">File Name</label>
              <input
                required
                maxLength={180}
                type="text"
                value={editFileName}
                onChange={(e) => setEditFileName(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Folder</label>
                <select
                  value={editFileFolderId}
                  onChange={(e) => setEditFileFolderId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  <option value="root">Unfiled Records</option>
                  {folders.map((fld) => (
                    <option key={fld.id} value={fld.id}>
                      {fld.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={editFileCategory}
                  onChange={(e) => setEditFileCategory(e.target.value as MedicalFileCategory)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  {MEDICAL_FILE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Record Date</label>
              <input
                type="date"
                value={editFileDate}
                onChange={(e) => setEditFileDate(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <textarea
                rows={3}
                maxLength={500}
                value={editFileNotes}
                onChange={(e) => setEditFileNotes(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Preview Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">{previewFile.fileName}</p>
                <p className="text-xs text-slate-500">
                  {getCategoryLabel(previewFile.category)} · {formatBytes(previewFile.fileSize)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadFile(previewFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewFile(null);
                    setPreviewUrl(null);
                  }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-4 overflow-auto flex items-center justify-center min-h-[360px]">
              {previewLoading ? (
                <p className="text-xs text-slate-600">Loading medical document...</p>
              ) : !previewUrl ? (
                <p className="text-xs text-red-600">Document preview unavailable.</p>
              ) : previewFile.mimeType.startsWith('image/') ? (
                <img
                  src={previewUrl}
                  alt={previewFile.fileName}
                  className="max-w-full max-h-[70vh] object-contain rounded-lg bg-white"
                />
              ) : previewFile.mimeType === 'application/pdf' ||
                previewFile.mimeType === 'text/plain' ? (
                <iframe
                  title={previewFile.fileName}
                  src={previewUrl}
                  className="w-full h-[70vh] bg-white rounded-lg border border-slate-200"
                />
              ) : (
                <div className="text-center space-y-3 bg-white p-8 rounded-xl border border-slate-200">
                  <FileText className="w-10 h-10 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-800">{previewFile.fileName}</p>
                  <p className="text-xs text-slate-500">
                    Inline preview is not supported for this document format. Use Download to open it locally.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownloadFile(previewFile)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg"
                  >
                    Download Document
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
