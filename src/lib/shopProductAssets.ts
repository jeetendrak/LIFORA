import helmetTagImg from '../assets/images/lifora_helmet_tag_rear_1795255356909.jpg';
import petTagImg from '../assets/images/lifora_pet_tag_1795254501663.jpg';
import patientTagImg from '../assets/images/lifora_patient_tag_1795254501475.jpg';
import kidsTagImg from '../assets/images/lifora_kids_tag_1795254501685.jpg';
import findOwnerTagImg from '../assets/images/lifora_find_owner_tag_dslr_1795255357942.jpg';
import type { ProductCardType, ProductItem } from '../types/lifora';

export const PRODUCT_ASSET_FALLBACKS = {
  helmetTag: helmetTagImg,
  petTag: petTagImg,
  patientTag: patientTagImg,
  kidsTag: kidsTagImg,
  findOwnerTag: findOwnerTagImg,
  healthIdCard: '/assets/aistudio/Lifora_Emergency_Health_ID_Card__1__7dca7628.webp',
};

export const SMART_TAG_TYPES = new Set<ProductCardType>([
  'helmet_tag',
  'pet_tag',
  'patient_tag',
  'kids_tag',
  'find_owner_tag',
]);

export function isSmartTagProduct(product: Pick<ProductItem, 'category' | 'cardType'>): boolean {
  return product.category === 'tag' || SMART_TAG_TYPES.has(product.cardType);
}

export function hasDualSideMedia(
  product: Pick<ProductItem, 'category' | 'cardType' | 'imageUrl' | 'backImageUrl'>
): boolean {
  if (product.backImageUrl?.trim()) {
    return true;
  }
  if (product.imageUrl?.trim()) {
    return false;
  }
  return !isSmartTagProduct(product);
}

export function getDefaultProductImage(
  product: Pick<ProductItem, 'id' | 'cardType' | 'fulfillmentType'>
): string {
  switch (product.cardType) {
    case 'helmet_tag':
      return PRODUCT_ASSET_FALLBACKS.helmetTag;
    case 'pet_tag':
      return PRODUCT_ASSET_FALLBACKS.petTag;
    case 'patient_tag':
      return PRODUCT_ASSET_FALLBACKS.patientTag;
    case 'kids_tag':
      return PRODUCT_ASSET_FALLBACKS.kidsTag;
    case 'find_owner_tag':
      return PRODUCT_ASSET_FALLBACKS.findOwnerTag;
    default:
      return PRODUCT_ASSET_FALLBACKS.healthIdCard;
  }
}

export function resolveProductImage(
  product: Pick<ProductItem, 'id' | 'cardType' | 'fulfillmentType' | 'imageUrl'>
): string {
  const custom = product.imageUrl?.trim();
  if (custom) return custom;
  return getDefaultProductImage(product);
}

export function formatProductTypeLabel(cardType: ProductCardType): string {
  switch (cardType) {
    case 'helmet_tag':
      return 'Helmet Tag (QR + NFC)';
    case 'pet_tag':
      return 'Pet Tag (QR + NFC)';
    case 'patient_tag':
      return 'Patient Alert Tag (QR + NFC)';
    case 'kids_tag':
      return 'Kids Safety Tag (QR + NFC)';
    case 'find_owner_tag':
      return 'Find My Owner Tag (QR + NFC)';
    case 'nfc_qr_pvc':
      return 'PVC NFC + QR Card';
    case 'metal_nfc':
      return 'Metal NFC + QR Card';
    case 'family_pack':
      return 'Family Pack (4 Cards)';
    case 'digital_pass':
      return 'Self-Print / Digital ID';
    default:
      return cardType;
  }
}

export async function compressProductImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, WebP, or SVG).');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Image file is larger than 8 MB. Please select a smaller image.');
  }

  if (file.type === 'image/svg+xml') {
    const svgText = await file.text();
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
    if (encoded.length > 350_000) {
      throw new Error('SVG artwork exceeds size limit. Please upload a PNG, JPG, or smaller SVG.');
    }
    return encoded;
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode image file.'));
    image.src = dataUrl;
  });

  const maxDim = 960;
  let width = img.naturalWidth || 800;
  let height = img.naturalHeight || 600;
  if (width > maxDim || height > maxDim) {
    const scale = maxDim / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas rendering unavailable in this browser.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.86;
  let output = canvas.toDataURL('image/webp', quality);
  if (!output.startsWith('data:image/webp')) {
    output = canvas.toDataURL('image/jpeg', quality);
  }
  while (output.length > 320_000 && quality > 0.4) {
    quality = Number((quality - 0.1).toFixed(2));
    output = canvas.toDataURL('image/jpeg', quality);
  }
  if (output.length > 360_000) {
    throw new Error('Image remains too large after compression. Please use a simpler or smaller image.');
  }
  return output;
}
