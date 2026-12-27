import shutil

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from app import store
from app.models.schemas import GithubUrlRequest, UploadResponse
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline
from app.services.repo_loader import cleanup_repository, load_from_github, load_from_zip
from app.services.session_auth import require_client_token
from app.services.session_persistence import hash_owner_token

router = APIRouter()


async def _analyze_repository(repo_path, repo_name: str | None = None, *, client_token: str = ""):
    job = create_job(repo_name or "repository")
    job.owner_token = client_token
    job.owner_token_hash = hash_owner_token(client_token)
    try:
        await run_in_threadpool(
            run_intelligence_pipeline,
            job,
            repo_path,
            repo_name,
            cleanup_after=False,
        )
    except store.SessionCapacityError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    return UploadResponse(session_id=job.session_id)


@router.post("/upload", response_model=UploadResponse)
async def upload_repo(
    file: UploadFile | None = File(None),
    github_url: str | None = None,
    client_token: str = Depends(require_client_token),
):
    if file is None and not github_url:
        raise HTTPException(status_code=400, detail="Provide a ZIP file or github_url")
    if file is not None and github_url:
        raise HTTPException(status_code=400, detail="Provide only one repository source")

    repo_path = None
    try:
        repo_label = None
        if file is not None:
            repo_path = await load_from_zip(file)
            if file.filename:
                repo_label = file.filename.removesuffix(".zip")
        else:
            repo_path = await run_in_threadpool(load_from_github, github_url)
            repo_label = (
                github_url.strip()
                .rstrip("/")
                .removeprefix("https://github.com/")
                .removesuffix(".git")
            )
        return await _analyze_repository(repo_path, repo_label, client_token=client_token)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=408, detail=str(exc)) from exc
    except Exception:
        raise HTTPException(status_code=500, detail="Repository analysis failed.")
    finally:
        if repo_path is not None:
            owned_root = cleanup_repository(repo_path)
            if owned_root is not None:
                shutil.rmtree(owned_root, ignore_errors=True)
        if file is not None:
            await file.close()


@router.post("/upload/github", response_model=UploadResponse)
async def upload_github(
    request: GithubUrlRequest,
    client_token: str = Depends(require_client_token),
):
    repo_path = None
    try:
        repo_path = await run_in_threadpool(
            load_from_github, str(request.github_url)
        )
        repo_label = (
            str(request.github_url)
            .strip()
            .rstrip("/")
            .removeprefix("https://github.com/")
            .removesuffix(".git")
        )
        return await _analyze_repository(repo_path, repo_label, client_token=client_token)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=408, detail=str(exc)) from exc
    except Exception:
        raise HTTPException(status_code=500, detail="GitHub repository analysis failed.")
    finally:
        if repo_path is not None:
            owned_root = cleanup_repository(repo_path)
            if owned_root is not None:
                shutil.rmtree(owned_root, ignore_errors=True)
