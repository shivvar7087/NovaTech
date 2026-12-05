import time
import io
from fastapi import APIRouter, UploadFile, File, HTTPException, Header
from typing import Dict, Any, List

from app.schemas import (
    QueryRequest,
    QueryResponse,
    DatasetSummary,
    UploadResponse
)
from app.data_loader import dataset_registry
from app.analysis_engine import AnalysisEngine
from app.gemma_service import gemma_service

router = APIRouter()
MAX_UPLOAD_BYTES = 25 * 1024 * 1024


def get_loader(dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    loader = dataset_registry.get(dataset_id)
    if loader is None:
        raise HTTPException(status_code=404, detail="Dataset session expired. Upload the file again.")
    return loader

@router.get("/health")
async def health_check(dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    ollama_ok = gemma_service.is_ollama_available()
    summary = get_loader(dataset_id).get_summary()
    return {
        "status": "healthy",
        "backend": "FastAPI",
        "ollama_connected": ollama_ok,
        "ollama_model": gemma_service.model_name if ollama_ok else "Not running (using rule engine)",
        "dataset_loaded": summary.total_records > 0,
        "current_dataset": summary.filename,
        "total_records": summary.total_records
    }

@router.get("/dataset/summary", response_model=DatasetSummary)
async def get_dataset_summary(dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    return get_loader(dataset_id).get_summary()

@router.get("/dataset/sample")
async def get_dataset_sample(limit: int = 15, dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    loader = get_loader(dataset_id)
    return {
        "records": loader.get_sample_records(limit=max(0, min(limit, 5000))),
        "filename": loader.current_filename
    }

@router.get("/buildings")
async def get_buildings(dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    summary = get_loader(dataset_id).get_summary()
    return {"buildings": summary.buildings}

@router.post("/dataset/upload", response_model=UploadResponse)
async def upload_dataset(file: UploadFile = File(...)):
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted.")

    try:
        contents = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(contents) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="CSV uploads are limited to 25 MB.")
        buffer = io.BytesIO(contents)
        dataset_id = dataset_registry.load_upload(buffer, filename=file.filename)
        if not dataset_id:
            raise HTTPException(status_code=400, detail="Could not parse or validate the uploaded CSV.")

        summary = dataset_registry.get(dataset_id).get_summary()
        return UploadResponse(
            status="success",
            message=f"Dataset '{file.filename}' successfully loaded with {summary.total_records} records.",
            dataset_id=dataset_id,
            summary=summary
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Upload failed: {str(e)}")

@router.post("/dataset/reset")
async def reset_dataset(dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    dataset_registry.reset(dataset_id)
    from app.data_loader import data_loader
    summary = data_loader.get_summary()
    return {
        "status": "success",
        "message": "Reset to default campus_electricity.csv",
        "summary": summary
    }

@router.post("/query", response_model=QueryResponse)
async def process_query(req: QueryRequest, dataset_id: str = Header(default=None, alias="X-Dataset-Id")):
    start_time = time.time()
    
    # 1. Fetch current DataFrame & Buildings
    loader = get_loader(dataset_id)
    df = loader.get_dataframe()
    if df is None or df.empty:
        raise HTTPException(status_code=400, detail="No active dataset available.")
    
    summary = loader.get_summary()
    available_buildings = summary.buildings

    # 2. Gemma AI Model interprets the question (NO calculation)
    intent, provider_info = gemma_service.interpret_question(
        req.question,
        available_buildings,
        summary.metric_columns,
        summary.primary_metric,
    )

    # Allow manual override if building_filter specified
    if req.building_filter and req.building_filter in available_buildings:
        if req.building_filter not in intent.target_buildings:
            intent.target_buildings.append(req.building_filter)

    # 3. Python Pandas calculates and verifies mathematical results
    verified_result = AnalysisEngine.analyze(df, intent)

    # 4. Gemma synthesizes explanation strictly referencing verified numbers
    explanation, explanation_model = gemma_service.explain_verified_results(req.question, intent, verified_result)

    elapsed_ms = round((time.time() - start_time) * 1000, 2)

    return QueryResponse(
        question=req.question,
        intent=intent,
        verified_result=verified_result,
        explanation=explanation,
        ai_provider=f"{provider_info} & {explanation_model}",
        processing_time_ms=elapsed_ms
    )

