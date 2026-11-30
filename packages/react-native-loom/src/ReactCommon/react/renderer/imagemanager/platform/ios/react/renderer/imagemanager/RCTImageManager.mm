/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import "RCTImageManager.h"

#import <cxxreact/TraceSection.h>
#import <react/utils/ManagedObjectWrapper.h>
#import <react/utils/SharedFunction.h>

#import <React/RCTImageCache.h>
#import <React/RCTImageLoaderWithAttributionProtocol.h>

#import <react/renderer/imagemanager/ImageResponse.h>
#import <react/renderer/imagemanager/ImageResponseObserver.h>

#import "RCTImagePrimitivesConversions.h"

using namespace facebook::react;

/** `RCTImageLoader`'s cache getter, which no public header declares. */
@protocol RCTImageCacheOwner <NSObject>
- (id<RCTImageCache>)imageCache;
@end

@implementation RCTImageManager {
  id<RCTImageLoaderWithAttributionProtocol> _imageLoader;
  dispatch_queue_t _backgroundSerialQueue;
}

- (instancetype)initWithImageLoader:(id<RCTImageLoaderWithAttributionProtocol>)imageLoader
{
  if (self = [super init]) {
    _imageLoader = imageLoader;
    _backgroundSerialQueue =
        dispatch_queue_create("com.facebook.react-native.image-manager-queue", DISPATCH_QUEUE_SERIAL);
  }

  return self;
}

- (UIImage *)cachedImageForRequest:(NSURLRequest *)request imageSource:(const ImageSource &)imageSource
{
  NSString *scheme = request.URL.scheme.lowercaseString;
  if (!([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) ||
      request.cachePolicy == NSURLRequestReloadIgnoringLocalCacheData ||
      ![(id)_imageLoader respondsToSelector:@selector(imageCache)]) {
    return nil;
  }
  id<RCTImageCache> cache = [(id<RCTImageCacheOwner>)_imageLoader imageCache];
  NSString *url = request.URL.absoluteString;
  UIImage *image = [cache imageForUrl:url
                                 size:CGSizeMake(imageSource.size.width, imageSource.size.height)
                                scale:imageSource.scale
                           resizeMode:RCTResizeModeStretch];
  return image ?: [cache imageForUrl:url size:CGSizeZero scale:1 resizeMode:RCTResizeModeStretch];
}

- (ImageRequest)requestImage:(ImageSource)imageSource surfaceId:(SurfaceId)surfaceId
{
  TraceSection s("RCTImageManager::requestImage");

  NSURLRequest *request = NSURLRequestFromImageSource(imageSource);
  std::shared_ptr<ImageTelemetry> telemetry;
  if ([self->_imageLoader shouldEnablePerfLoggingForRequestUrl:request.URL]) {
    telemetry = std::make_shared<ImageTelemetry>(surfaceId);
  } else {
    telemetry = nullptr;
  }

  auto sharedResumeFunction = SharedFunction<>();
  auto sharedCancelationFunction = SharedFunction<>();
  auto imageRequest = ImageRequest(imageSource, telemetry, sharedResumeFunction, sharedCancelationFunction);
  auto weakObserverCoordinator =
      (std::weak_ptr<const ImageResponseObserverCoordinator>)imageRequest.getSharedObserverCoordinator();

  // Loom: an image already decoded in the loader's cache completes the request here, where it is made (layout), so
  // the view shows it in the frame it is mounted in, as SDWebImage does with its memory cache. Through the loader it
  // arrived after three queue hops, a frame or more later: a recycled list row showed no image first. The lookup is
  // the loader's own (same key, same fallback to the prefetched full-size entry); everything else takes the loader.
  if (UIImage *cached = [self cachedImageForRequest:request imageSource:imageSource]; cached && !telemetry) {
    imageRequest.getSharedObserverCoordinator()->nativeImageResponseComplete(
        ImageResponse(wrapManagedObject(cached), nullptr));
    return imageRequest;
  }

  /*
   * Even if an image is being loaded asynchronously on some other background thread, some other preparation
   * work (such as creating an `NSURLRequest` object and some obscure logic inside `RCTImageLoader`) can take a couple
   * of milliseconds, so we have to offload this to a separate thread. `ImageRequest` can be created as part of the
   * layout process, so it must be highly performant.
   *
   * Technically, we don't need to dispatch this to *serial* queue. The interface of `RCTImageLoader` promises to be
   * fully thread-safe. However, in reality, it crashes when we request images on concurrently on different threads. See
   * T46024425 for more details.
   */
  dispatch_async(_backgroundSerialQueue, ^{
    auto completionBlock = ^(NSError *error, UIImage *image, id metadata) {
      auto observerCoordinator = weakObserverCoordinator.lock();
      if (!observerCoordinator) {
        return;
      }

      if (image && !error) {
        auto wrappedMetadata = metadata ? wrapManagedObject(metadata) : nullptr;
        observerCoordinator->nativeImageResponseComplete(ImageResponse(wrapManagedObject(image), wrappedMetadata));
      } else {
        auto wrappedError = error ? wrapManagedObject(error) : nullptr;
        observerCoordinator->nativeImageResponseFailed(ImageLoadError(wrappedError));
      }
    };

    auto progressBlock = ^(int64_t progress, int64_t total) {
      auto observerCoordinator = weakObserverCoordinator.lock();
      if (!observerCoordinator) {
        return;
      }

      observerCoordinator->nativeImageResponseProgress((float)progress / (float)total, progress, total);
    };

    void (^startRequest)() = ^() {
      RCTImageURLLoaderRequest *loaderRequest =
          [self->_imageLoader loadImageWithURLRequest:request
                                                 size:CGSizeMake(imageSource.size.width, imageSource.size.height)
                                                scale:imageSource.scale
                                              clipped:NO
                                           resizeMode:RCTResizeModeStretch
                                             priority:RCTImageLoaderPriorityImmediate
                                          attribution:{
                                                          .surfaceId = surfaceId,
                                                      }
                                        progressBlock:progressBlock
                                     partialLoadBlock:nil
                                      completionBlock:completionBlock];

      RCTImageLoaderCancellationBlock cancelationBlock = loaderRequest.cancellationBlock;
      sharedCancelationFunction.assign([cancelationBlock]() { cancelationBlock(); });
    };

    startRequest();

    sharedResumeFunction.assign([startRequest]() { startRequest(); });
  });

  return imageRequest;
}

@end
