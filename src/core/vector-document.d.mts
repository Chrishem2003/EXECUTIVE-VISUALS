export type VectorShapeType="rect"|"ellipse"|"line"|"text";
export interface VectorShape{
 id:string;type:VectorShapeType;x:number;y:number;width:number;height:number;fill:string;stroke:string;strokeWidth:number;opacity:number;
 text?:string;fontSize?:number;fontFamily?:string;fontWeight?:string;
}
export interface VectorDocument{
 schemaVersion:1;title:string;width:number;height:number;background:string;shapes:readonly VectorShape[];
}
export function createVectorDocument(options?:{width?:number;height?:number;background?:string;title?:string}):VectorDocument;
export function validateVectorDocument(value:unknown):VectorDocument;
export function createVectorShape(type:VectorShapeType,id:string,overrides?:Partial<VectorShape>):VectorShape;
export function addVectorShape(document:VectorDocument,shape:VectorShape):VectorDocument;
export function updateVectorShape(document:VectorDocument,id:string,patch:Partial<VectorShape>):VectorDocument;
export function duplicateVectorShape(document:VectorDocument,id:string,newId:string):VectorDocument;
export function duplicateVectorShapes(document:VectorDocument,ids:string[],newIds:string[]):VectorDocument;
export function alignVectorShapeToArtboard(document:VectorDocument,id:string,alignment:"left"|"center-horizontal"|"right"|"top"|"center-vertical"|"bottom"):VectorDocument;
export function alignVectorShapesToArtboard(document:VectorDocument,ids:string[],alignment:"left"|"center-horizontal"|"right"|"top"|"center-vertical"|"bottom"):VectorDocument;
export function moveVectorShapes(document:VectorDocument,ids:string[],deltaX:number,deltaY:number):VectorDocument;
export function snapVectorShapeToGrid(document:VectorDocument,id:string,gridSize?:number):VectorDocument;
export function removeVectorShape(document:VectorDocument,id:string):VectorDocument;
export function moveVectorShape(document:VectorDocument,id:string,direction:"up"|"down"|"front"|"back"):VectorDocument;
export function parseVectorSvg(source:string):VectorDocument;
export function serializeVectorSvg(document:VectorDocument):string;
export function uploadVectorDocumentAsset(options:{document:VectorDocument;projectId:string;apiRequest:(path:string,options?:RequestInit)=>Promise<any>;fetchImpl?:typeof fetch;cryptoImpl?:Crypto}):Promise<{id:string;projectId:string;mediaType:string;[key:string]:unknown}>;
export function downloadVectorDocumentAsset(options:{assetId:string;projectId:string;apiRequest:(path:string,options?:Record<string,unknown>)=>Promise<any>;fetchImpl?:typeof fetch;cryptoImpl?:Crypto}):Promise<VectorDocument>;
