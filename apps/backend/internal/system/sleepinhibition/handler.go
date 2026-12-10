package sleepinhibition

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
)

func RegisterRoutes(read, admin *gin.RouterGroup, service *Service) {
	read.GET("/sleep-inhibition", handleGet(service))
	admin.PATCH("/sleep-inhibition", handleUpdate(service))
}

func handleGet(service *Service) gin.HandlerFunc {
	return func(ctx *gin.Context) {
		response, err := service.Get(ctx.Request.Context())
		if err != nil {
			ctx.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load sleep inhibition settings"})
			return
		}
		ctx.JSON(http.StatusOK, response)
	}
}

func handleUpdate(service *Service) gin.HandlerFunc {
	return func(ctx *gin.Context) {
		var request struct {
			Enabled      *bool `json:"enabled"`
			GraceMinutes *int  `json:"grace_minutes"`
			AwayMinutes  *int  `json:"away_minutes"`
			LidAwake     *bool `json:"lid_awake"`
		}
		if err := ctx.ShouldBindJSON(&request); err != nil ||
			(request.Enabled == nil && request.GraceMinutes == nil && request.AwayMinutes == nil && request.LidAwake == nil) {
			ctx.JSON(http.StatusBadRequest, gin.H{"error": "enabled must be a boolean"})
			return
		}
		response, err := service.Apply(ctx.Request.Context(), Update{
			Enabled:      request.Enabled,
			GraceMinutes: request.GraceMinutes,
			AwayMinutes:  request.AwayMinutes,
			LidAwake:     request.LidAwake,
		})
		if err != nil {
			if errors.Is(err, ErrInvalidPersisted) {
				ctx.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load sleep inhibition settings"})
				return
			}
			ctx.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save sleep inhibition settings"})
			return
		}
		ctx.JSON(http.StatusOK, response)
	}
}
