from __future__ import annotations

from fastapi import APIRouter, Request

from app.core.responses import JSONResponse

router = APIRouter()


@router.get("/contact")
async def contact(request: Request) -> JSONResponse:
    return JSONResponse(
        {
            "success": True,
            "requestId": getattr(request.state, "request_id", "unknown"),
            "hotel": "Hotel PNS Nakshatra",
            "address": "No. 171, Arcot Main Road, Rangapuram, Vellore - 632009, Tamil Nadu, India",
            "phone": "+91 75984 98603",
            "landlines": ["0416 2266111", "0416 2266222"],
            "whatsapp": "https://wa.me/917598498603",
            "email": "fo@hotelpnsnakshatra.com",
            "map": "https://www.google.com/maps?q=Hotel+PNS+Nakshatra,+No.+171,+Arcot+Main+Road,+Rangapuram,+Vellore+632009&output=embed",
            "mapLink": "https://maps.app.goo.gl/MhVVYxgfvEiwWW6d8",
            "social": {
                "facebook": "https://www.facebook.com/pnsnakshatra",
                "instagram": "https://www.instagram.com/hotelpnsnakshatra",
            },
        }
    )
