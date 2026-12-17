'use strict';

function SettingsCtrl($scope, $rootScope, config, articlesService) {

    $scope.config = config;
    $scope.backgroundPresets = $rootScope.backgroundPresets || [];

    var THEME_LABELS = {
        'paper': 'Paper',
        'grayscale': 'Grayscale',
        'sepia': 'Sepia',
        'mint-fresh': 'Mint Fresh',
        'cherry-bloom': 'Cherry Bloom',
        'blue-cooler': 'Blue Cooler',
        'night': 'Midnight',
        'redshift': 'Redshift',
        'cappuccino': 'Cappuccino',
        'blue-terminal': 'Blue Terminal',
        'phosphor': 'Green Phosphor',
        'orange-phosphor': 'Orange Display'
    };

    $scope.peapixCountries = [
        { code: 'us', label: 'United States' },
        { code: 'jp', label: 'Japan' }
    ];

    $scope.backgroundOverlayOptions = [
        { value: 'scanlines', label: 'Scanlines' },
        { value: 'diagonal-scanlines', label: 'Diagonal scanlines' },
        { value: 'blur', label: 'Soft blur' },
        { value: 'pixel-matrix', label: 'Pixel matrix' },
        { value: 'droplets', label: 'Droplets' }
    ];

    $scope.customUrlInput = (config.backgroundCustomSource === 'url' && config.backgroundCustomUrl) ? config.backgroundCustomUrl : '';
    $scope.customError = '';
    $scope.customNotice = '';
    $scope.customBusy = false;
    $scope.peapixLoading = false;
    $scope.peapixError = '';

    function safeApply() {
        if (!$scope.$$phase && !$scope.$root.$$phase) {
            $scope.$apply();
        }
    }

    $scope.getActiveThemeLabel = function () {
        return THEME_LABELS[config.readingSurface] || 'Paper';
    };

    $scope.getCustomPreviewStyle = function () {
        var url = config.backgroundCustomUrl;
        if (!url || ($rootScope.isSafeBackdropUrl && !$rootScope.isSafeBackdropUrl(url))) {
            return {};
        }
        var style = {
            'background-image': 'url("' + url.replace(/"/g, '%22') + '")'
        };
        if (config.backgroundCustomTile) {
            style['background-repeat'] = 'repeat';
            style['background-size'] = 'auto';
            style['background-position'] = 'top left';
        }
        return style;
    };

    $scope.selectBackgroundMode = function (mode) {
        $scope.customError = '';
        $scope.customNotice = '';
        $scope.peapixError = '';
        config.backgroundMode = mode;
        if (mode === 'peapix') {
            $scope.loadPeapixToday(false);
        }
    };

    $scope.selectBackgroundPreset = function (preset) {
        if (!preset) return;
        config.backgroundPresetId = preset.id;
        config.backgroundMode = 'preset';
    };

    $scope.applyCustomBackgroundUrl = function () {
        var raw = String($scope.customUrlInput || '').trim();
        $scope.customError = '';
        $scope.customNotice = '';
        if (!raw) {
            $scope.customError = 'Please enter an image URL.';
            return;
        }
        if (!$rootScope.isSafeBackdropUrl || !$rootScope.isSafeBackdropUrl(raw) || raw.indexOf('/') === 0) {
            var parsedOk = false;
            try {
                var u = new URL(raw);
                parsedOk = (u.protocol === 'http:' || u.protocol === 'https:');
            } catch (e) {
                parsedOk = false;
            }
            if (!parsedOk) {
                $scope.customError = 'Please enter a valid http:// or https:// image URL.';
                return;
            }
        }
        $scope.customBusy = true;
        var probe = new Image();
        probe.referrerPolicy = 'no-referrer';
        probe.onload = function () {
            $scope.customBusy = false;
            config.backgroundCustomUrl = raw;
            config.backgroundCustomSource = 'url';
            config.backgroundMode = 'custom';
            $scope.customNotice = 'Background URL applied.';
            safeApply();
        };
        probe.onerror = function () {
            $scope.customBusy = false;
            $scope.customError = 'Could not load that image URL. Check that it points directly to an image.';
            safeApply();
        };
        probe.src = raw;
    };

    $scope.onBackgroundFileSelected = function (files) {
        if (!files || !files.length) return;
        var file = files[0];
        $scope.customError = '';
        $scope.customNotice = '';
        if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type || '')) {
            $scope.customError = 'Please select a JPG, PNG, WebP, or GIF image.';
            return;
        }
        if (file.size > 8 * 1024 * 1024) {
            $scope.customError = 'Image file must be smaller than 8 MB.';
            return;
        }
        $scope.customBusy = true;
        var reader = new FileReader();
        reader.onload = function (evt) {
            var dataUrl = evt && evt.target ? evt.target.result : '';
            fetch('/api/background/upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dataUrl: dataUrl })
            })
            .then(function (resp) {
                return resp.json().then(function (data) {
                    if (!resp.ok || (data && data.error)) {
                        throw new Error((data && data.error) || 'Upload failed');
                    }
                    return data;
                });
            })
            .then(function (data) {
                $scope.customBusy = false;
                config.backgroundCustomUrl = data.url;
                config.backgroundCustomSource = 'upload';
                config.backgroundMode = 'custom';
                $scope.customNotice = 'Uploaded "' + file.name + '".';
                safeApply();
            })
            .catch(function (err) {
                $scope.customBusy = false;
                $scope.customError = (err && err.message) || 'Failed to upload image.';
                safeApply();
            });
        };
        reader.onerror = function () {
            $scope.customBusy = false;
            $scope.customError = 'Could not read the selected file.';
            safeApply();
        };
        reader.readAsDataURL(file);
    };

    $scope.clearCustomBackground = function () {
        config.backgroundCustomUrl = '';
        $scope.customUrlInput = '';
        $scope.customError = '';
        $scope.customNotice = '';
        if (config.backgroundMode === 'custom') {
            config.backgroundMode = 'default';
        }
    };

    $scope.loadPeapixToday = function (force) {
        if (!$rootScope.refreshPeapixBackground) return;
        $scope.peapixLoading = true;
        $scope.peapixError = '';
        $rootScope.refreshPeapixBackground(Boolean(force))
        .then(function () {
            $scope.peapixLoading = false;
            safeApply();
        })
        .catch(function (err) {
            $scope.peapixLoading = false;
            $scope.peapixError = (err && err.message) || 'Could not reach Peapix API.';
            safeApply();
        });
    };

    $scope.onPeapixCountryChange = function () {
        if (config.backgroundMode === 'peapix') {
            $scope.loadPeapixToday(false);
        }
    };

    if (config.backgroundMode === 'peapix') {
        $scope.loadPeapixToday(false);
    }

    var trashLimitTimer = null;
    $scope.$watch(function () {
        return (config.limitDeletedArticles ? '1:' : '0:') + String(config.maxDeletedArticles || 100);
    }, function (newVal, oldVal) {
        if (newVal === oldVal || !config.limitDeletedArticles) {
            return;
        }
        if (trashLimitTimer) {
            clearTimeout(trashLimitTimer);
        }
        trashLimitTimer = setTimeout(function () {
            trashLimitTimer = null;
            if (config.limitDeletedArticles && articlesService && typeof articlesService.enforceTrashLimit === 'function') {
                articlesService.enforceTrashLimit();
            }
        }, 200);
    });
}